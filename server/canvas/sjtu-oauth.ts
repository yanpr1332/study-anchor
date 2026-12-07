import { randomBytes, timingSafeEqual } from "node:crypto";

// Server-side staging only. Do not import from Electron or browser code.
export const SJTU_CANVAS_ORIGIN = "https://oc.sjtu.edu.cn";
export const CANVAS_READ_SCOPES = Object.freeze([
  "url:GET|/api/v1/courses",
  "url:GET|/api/v1/courses/:course_id/assignments",
  "url:GET|/api/v1/calendar_events",
] as const);

const AUTH = SJTU_CANVAS_ORIGIN + "/login/oauth2/auth";
const TOKEN = SJTU_CANVAS_ORIGIN + "/login/oauth2/token";
const STATE_TTL_MS = 5 * 60_000;
const MAX_PENDING = 256;
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
type Failure = "not_configured" | "invalid_callback" | "denied" | "busy"
  | "authorization_expired" | "unavailable" | "invalid_response";
export class CanvasOAuthError extends Error {
  constructor(readonly code: Failure) {
    super("Canvas OAuth: " + code);
    this.name = "CanvasOAuthError";
  }
}

/** Supply from a server operator only, after the school confirms scope enforcement. */
export interface ApprovedCanvasKey {
  readonly schoolApprovedScopedKey: true;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly scopes: readonly string[];
}

/** Server-only credentials, never a response DTO or an Electron IPC payload. */
export interface CanvasGrant {
  readonly canvasUserId: number;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
}

function sameScopes(scopes: readonly string[]): boolean {
  return scopes.length === CANVAS_READ_SCOPES.length
    && CANVAS_READ_SCOPES.every((scope) => scopes.includes(scope));
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
    && value.length <= 4096 && !/[^!-~]/.test(value);
}

function httpsCallback(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port
      || !url.hostname.includes(".") || url.pathname === "/") {
    throw new CanvasOAuthError("not_configured");
  }
  return url;
}

/**
 * Single-process staging helper. The caller must provide the authenticated
 * server session ID (never a query parameter), rate-limit authorization starts,
 * and keep the returned grant in its confidential server-side credential store.
 * No listener, default network transport, or deployment is provided here.
 */
export function createSjtuCanvasOAuth(
  approved: ApprovedCanvasKey | null,
  fetcher: Fetcher,
  now: () => number = Date.now,
) {
  if (!approved || approved.schoolApprovedScopedKey !== true
      || !/^\d{1,40}$/.test(approved.clientId) || !nonempty(approved.clientSecret)
      || !sameScopes(approved.scopes)) {
    throw new CanvasOAuthError("not_configured");
  }
  const { clientId, clientSecret, redirectUri } = approved;
  let callback: URL;
  try {
    callback = httpsCallback(redirectUri);
    if (callback.href !== redirectUri || /[?#]/.test(redirectUri)) throw new Error();
  } catch {
    throw new CanvasOAuthError("not_configured");
  }

  const pending = new Map<string, { state: string; binding: string; expiresAt: number }>();

  async function request(method: "POST" | "DELETE", options: RequestInit): Promise<Response> {
    try {
      return await fetcher(TOKEN, {
        ...options, method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new CanvasOAuthError("unavailable");
    }
  }

  async function exchange(
    flow: { code: string } | { refreshToken: string; canvasUserId: number },
  ): Promise<CanvasGrant> {
    const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri });
    if ("code" in flow) {
      body.set("grant_type", "authorization_code");
      body.set("code", flow.code);
    } else {
      body.set("grant_type", "refresh_token");
      body.set("refresh_token", flow.refreshToken);
    }
    const response = await request("POST", {
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if ([400, 401, 403].includes(response.status)) throw new CanvasOAuthError("authorization_expired");
    if (!response.ok) throw new CanvasOAuthError("unavailable");

    let payload: unknown;
    try { payload = await response.json(); }
    catch { throw new CanvasOAuthError("invalid_response"); }

    const token = payload as {
      access_token?: unknown; refresh_token?: unknown; token_type?: unknown;
      expires_in?: number; scope?: unknown; user?: { id?: number };
    } | null;
    const id = token?.user?.id;
    const seconds = token?.expires_in;
    const refreshToken = token?.refresh_token === undefined && "refreshToken" in flow
      ? flow.refreshToken : token?.refresh_token;
    if (!token || token.token_type !== "Bearer" || !nonempty(token.access_token)
        || !nonempty(refreshToken)
        || typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 3600
        || typeof id !== "number" || !Number.isSafeInteger(id) || id < 1
        || ("canvasUserId" in flow && id !== flow.canvasUserId)
        || (token.scope !== undefined && (typeof token.scope !== "string" || !sameScopes(token.scope.split(" "))))) {
      throw new CanvasOAuthError("invalid_response");
    }
    return { canvasUserId: id, accessToken: token.access_token, refreshToken, expiresAt: now() + seconds * 1000 };
  }

  return {
    begin(sessionId: string, binding = sessionId): string {
      if (!nonempty(sessionId) || !nonempty(binding)) throw new CanvasOAuthError("invalid_callback");
      const time = now();
      for (const [id, entry] of pending) if (entry.expiresAt <= time) pending.delete(id);
      if (!pending.has(sessionId) && pending.size >= MAX_PENDING) throw new CanvasOAuthError("busy");
      const state = randomBytes(32).toString("base64url");
      pending.set(sessionId, { state, binding, expiresAt: time + STATE_TTL_MS });
      const url = new URL(AUTH);
      url.search = new URLSearchParams({
        client_id: clientId, response_type: "code", redirect_uri: redirectUri,
        state, scope: CANVAS_READ_SCOPES.join(" "),
      }).toString();
      return url.href;
    },

    cancel(sessionId: string): void { pending.delete(sessionId); },

    async complete(sessionId: string, callbackUrl: string, binding = sessionId): Promise<CanvasGrant> {
      let url: URL;
      try { url = httpsCallback(callbackUrl); }
      catch { throw new CanvasOAuthError("invalid_callback"); }
      if (url.origin !== callback.origin || url.pathname !== callback.pathname
          || callbackUrl.includes("#") || callbackUrl.length > 8192) {
        throw new CanvasOAuthError("invalid_callback");
      }
      const states = url.searchParams.getAll("state");
      const entry = pending.get(sessionId);
      if (!entry || entry.binding !== binding || entry.expiresAt <= now() || states.length !== 1
          || !/^[A-Za-z0-9_-]{43}$/.test(states[0])
          || !timingSafeEqual(Buffer.from(entry.state), Buffer.from(states[0]))) {
        throw new CanvasOAuthError("invalid_callback");
      }
      const codes = url.searchParams.getAll("code");
      const errors = url.searchParams.getAll("error");
      if (errors.length === 1 && codes.length === 0) {
        pending.delete(sessionId);
        throw new CanvasOAuthError("denied");
      }
      if (errors.length !== 0 || codes.length !== 1 || !nonempty(codes[0])) {
        throw new CanvasOAuthError("invalid_callback");
      }
      // Consume synchronously before network I/O, even if the exchange fails.
      pending.delete(sessionId);
      return exchange({ code: codes[0] });
    },

    refresh(grant: CanvasGrant): Promise<CanvasGrant> {
      if (!nonempty(grant.refreshToken) || !Number.isSafeInteger(grant.canvasUserId) || grant.canvasUserId < 1) {
        return Promise.reject(new CanvasOAuthError("invalid_response"));
      }
      return exchange({ refreshToken: grant.refreshToken, canvasUserId: grant.canvasUserId });
    },

    async revoke(grant: CanvasGrant): Promise<void> {
      if (!nonempty(grant.accessToken)) throw new CanvasOAuthError("invalid_response");
      const response = await request("DELETE", {
        headers: { authorization: "Bearer " + grant.accessToken },
      });
      if (response.status === 401 || response.status === 403) throw new CanvasOAuthError("authorization_expired");
      if (!response.ok) throw new CanvasOAuthError("unavailable");
    },
  };
}
