import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { CanvasAppPrincipal } from "./sjtu-account";
import type { CanvasHttpAuth } from "./sjtu-http";

export const CANVAS_SESSION_COOKIE = "__Host-sa-canvas";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ACCOUNT = /^[A-Za-z0-9_.:@-]{1,256}$/;
const SESSION_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const BROWSER_SECONDS = 15 * 60;
const DESKTOP_SECONDS = 30 * 60;
const LIMIT_PER_ACCOUNT = 12;
type Channel = CanvasHttpAuth["channel"];
type Session = { session_id: string; account_id: string; channel: Channel; expires_ms: number };

function cookieHeader(value: string, maxAge: number): string {
  return CANVAS_SESSION_COOKIE + "=" + value + "; Path=/; Max-Age=" + maxAge + "; Secure; HttpOnly; SameSite=Lax";
}

/**
 * Single-host credential authority for verified application identities. Calls
 * that mint/revoke credentials are server-only: never source accountId from
 * a browser form, URL, or Desktop JSON. The host owns primary sign-in.
 */
export function createSjtuCanvasSessions(database: DatabaseSync, indexKey: Uint8Array, now = Date.now) {
  if (!(indexKey instanceof Uint8Array) || indexKey.byteLength !== 32 || indexKey.every(byte => byte === 0)) {
    throw new Error("Canvas session index key must be 32 bytes");
  }
  const key = Buffer.from(indexKey);
  const fingerprint = (channel: Channel, token: string) =>
    createHmac("sha256", key).update(JSON.stringify(["canvas-session-v1", channel, token])).digest("hex");
  database.exec(`
    CREATE TABLE IF NOT EXISTS canvas_sessions_v1 (
      token_index TEXT PRIMARY KEY NOT NULL,
      session_id TEXT NOT NULL UNIQUE,
      account_id TEXT NOT NULL,
      channel TEXT NOT NULL CHECK(channel IN ('browser', 'desktop')),
      expires_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS canvas_sessions_expiry_v1 ON canvas_sessions_v1(expires_ms);
    CREATE INDEX IF NOT EXISTS canvas_sessions_account_v1 ON canvas_sessions_v1(account_id);
  `);
  const find = database.prepare("SELECT session_id,account_id,channel,expires_ms FROM canvas_sessions_v1 WHERE token_index=?");
  const expire = database.prepare("DELETE FROM canvas_sessions_v1 WHERE expires_ms<=?");
  const count = database.prepare("SELECT count(*) AS n FROM canvas_sessions_v1 WHERE account_id=?");
  const remove = database.prepare("DELETE FROM canvas_sessions_v1 WHERE account_id=? AND session_id=?");
  const rotate = database.prepare("DELETE FROM canvas_sessions_v1 WHERE account_id=? AND session_id=? AND channel='desktop'");
  const insert = database.prepare("INSERT INTO canvas_sessions_v1 VALUES (?,?,?,?,?)");

  const checkAccount = (account: string) => {
    if (typeof account !== "string" || !ACCOUNT.test(account)) throw new Error("Missing verified application account");
  };
  const checkSessionId = (id: string) => {
    if (typeof id !== "string" || !SESSION_ID.test(id)) throw new Error("Invalid Canvas session identifier");
  };
  const epoch = () => {
    const time = now();
    if (!Number.isSafeInteger(time) || time < 0 || time > 8.64e15 - DESKTOP_SECONDS * 1000) {
      throw new Error("Invalid Canvas session clock");
    }
    return time;
  };

  function mint(account: string, channel: Channel, replacing?: string) {
    checkAccount(account);
    if (replacing !== undefined) checkSessionId(replacing);
    const seconds = channel === "browser" ? BROWSER_SECONDS : DESKTOP_SECONDS;
    const time = epoch(), expires = time + seconds * 1000;
    const token = randomBytes(32).toString("base64url"), sessionId = randomUUID();
    database.exec("BEGIN IMMEDIATE");
    try {
      expire.run(time);
      if (replacing !== undefined && rotate.run(account, replacing).changes !== 1)
        throw new Error("No active Desktop credential for this verified account");
      if (Number(count.get(account)?.n) >= LIMIT_PER_ACCOUNT) throw new Error("Too many active Canvas sessions");
      insert.run(fingerprint(channel, token), sessionId, account, channel, expires);
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
    return { token, sessionId, expiresAt: new Date(expires).toISOString() };
  }

  function authenticate(request: Request): CanvasHttpAuth | null {
    const authorization = request.headers.get("authorization");
    const cookies = request.headers.get("cookie") ?? "";
    if (cookies.length > 8192) return null;
    const matches = cookies.split(";").map(cookie => cookie.trim())
      .filter(cookie => cookie.startsWith(CANVAS_SESSION_COOKIE + "="));
    if (matches.length > 1 || (authorization !== null && matches.length !== 0)) return null;
    let token: string, channel: Channel;
    if (authorization !== null) {
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization);
      if (!match) return null;
      token = match[1];
      channel = "desktop";
    } else {
      token = matches[0]?.slice(CANVAS_SESSION_COOKIE.length + 1) ?? "";
      if (!TOKEN.test(token)) return null;
      channel = "browser";
    }
    const row = find.get(fingerprint(channel, token)) as Session | undefined;
    if (!row || row.channel !== channel || row.expires_ms <= epoch()) return null;
    return { channel, principal: {accountId: row.account_id, sessionId: row.session_id} };
  }
  return {
    authenticate,
    isBrowserActive(principal: CanvasAppPrincipal) {
      const row = database.prepare("SELECT expires_ms FROM canvas_sessions_v1 WHERE session_id=? AND account_id=? AND channel='browser'")
        .get(principal.sessionId,principal.accountId);
      return typeof row?.expires_ms === "number" && row.expires_ms > epoch();
    },
    issueBrowser(accountId: string) {
      const { token, ...session } = mint(accountId, "browser");
      return {...session, setCookie: cookieHeader(token, BROWSER_SECONDS)};
    },
    issueDesktop(accountId: string) {
      const { token, ...session } = mint(accountId, "desktop");
      return {...session, bearer: token};
    },
    rotateDesktop(accountId: string, sessionId: string) {
      const { token, ...session } = mint(accountId, "desktop", sessionId);
      return {...session, bearer: token};
    },
    revoke(accountId: string, sessionId: string) {
      checkAccount(accountId);
      checkSessionId(sessionId);
      return remove.run(accountId, sessionId).changes === 1;
    },
    revokeAccount(accountId: string) {
      checkAccount(accountId);
      return Number(database.prepare("DELETE FROM canvas_sessions_v1 WHERE account_id=?").run(accountId).changes);
    },
    clearBrowserCookie() { return cookieHeader("", 0); },
    purgeExpired() { return Number(expire.run(epoch()).changes); },
  };
}
