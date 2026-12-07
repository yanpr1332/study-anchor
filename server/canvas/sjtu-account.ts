import { createHash } from "node:crypto";
import { CanvasApi } from "../../src/main/connectors/canvas-api";
import { canvasFailureKind } from "../../src/main/connectors/canvas-failure";
import { parseCanvasCourseId } from "../../src/shared/canvas-model";
import {
  CanvasOAuthError, createSjtuCanvasOAuth, SJTU_CANVAS_ORIGIN,
  type ApprovedCanvasKey, type CanvasGrant,
} from "./sjtu-oauth";

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Host must implement an encrypted server-side vault, keyed by authenticated app account. */
export interface CanvasAccountVault {
  load(accountId: string): Promise<CanvasGrant | null>;
  save(accountId: string, grant: CanvasGrant): Promise<void>;
  clear(accountId: string): Promise<void>;
}

/** Supplied by host authentication, never from request parameters or the desktop. */
export interface CanvasAppPrincipal {
  accountId: string;
  sessionId: string;
}

type AccountFailure = "unauthenticated" | "not_connected" | "invalid_request" |
  "account_mismatch" | "busy" | "permissions" | "rate_limited" | "unavailable";
export class CanvasAccountError extends Error {
  constructor(readonly code: AccountFailure) {
    super("Canvas account: " + code);
    this.name = "CanvasAccountError";
  }
}

const REFRESH_MARGIN = 30_000;
const MAX_ACTIVE_ACCOUNTS = 128;

/**
 * Framework-neutral, single-process adapter for the approved Canvas host.
 * Authenticate each request and apply origin/CSRF checks, rate limits and
 * no-store responses in the host. The callback is a browser-only endpoint;
 * never relay its URL/code to the desktop. Only begin() returns an OAuth URL.
 */
export function createSjtuCanvasAccount(
  approved: ApprovedCanvasKey | null,
  vault: CanvasAccountVault,
  fetcher: Fetcher,
  now: () => number = Date.now,
) {
  const oauth = createSjtuCanvasOAuth(approved, fetcher, now);
  const active = new Set<string>();

  async function perform<T>(principal: CanvasAppPrincipal | null,
    operation: (accountId: string, stateKey: string) => Promise<T>): Promise<T> {
    if (!principal || ![principal.accountId, principal.sessionId].every(
      value => typeof value === "string" && /^[A-Za-z0-9_.:@-]{1,256}$/.test(value),
    )) throw new CanvasAccountError("unauthenticated");
    const { accountId, sessionId } = principal;
    if (active.has(accountId) || active.size >= MAX_ACTIVE_ACCOUNTS) throw new CanvasAccountError("busy");
    active.add(accountId);
    const stateKey = createHash("sha256").update(JSON.stringify([accountId, sessionId])).digest("hex");
    try {
      return await operation(accountId, stateKey);
    } catch (error) {
      if (error instanceof CanvasAccountError || error instanceof CanvasOAuthError) throw error;
      const kind = canvasFailureKind(error);
      throw new CanvasAccountError(kind === "authentication" ? "not_connected"
        : kind === "permissions" ? "permissions" : kind === "rate-limit" ? "rate_limited"
        : "unavailable");
    } finally {
      active.delete(accountId);
    }
  }

  function dataClient(grant: CanvasGrant): CanvasApi {
    return new CanvasApi(SJTU_CANVAS_ORIGIN, grant.accessToken, fetcher, grant.canvasUserId);
  }

  async function refresh(accountId: string, grant: CanvasGrant): Promise<CanvasGrant> {
    const rotated = await oauth.refresh(grant);
    await vault.save(accountId, rotated);
    return rotated;
  }

  function read<T>(principal: CanvasAppPrincipal | null, validate: () => (api: CanvasApi) => Promise<T>, expectedUserId?: number) {
    return perform(principal, async accountId => {
      const operation = validate();
      let grant = await vault.load(accountId);
      if (!grant) throw new CanvasAccountError("not_connected");
      if (expectedUserId !== undefined && expectedUserId !== grant.canvasUserId) {
        throw new CanvasAccountError("account_mismatch");
      }
      const refreshed = grant.expiresAt <= now() + REFRESH_MARGIN;
      if (refreshed) grant = await refresh(accountId, grant);
      try {
        return await operation(dataClient(grant));
      } catch (error) {
        if (refreshed || canvasFailureKind(error) !== "authentication") throw error;
        return operation(dataClient(await refresh(accountId, grant)));
      }
    });
  }

  function courseId(input: unknown): number {
    try { return parseCanvasCourseId(input); }
    catch { throw new CanvasAccountError("invalid_request"); }
  }

  return {
    begin: (principal: CanvasAppPrincipal | null) =>
      perform(principal, async (accountId, stateKey) => ({ authorizationUrl: oauth.begin(accountId, stateKey) })),

    complete: (principal: CanvasAppPrincipal | null, callbackUrl: string) =>
      perform(principal, async (accountId, stateKey) => {
        const existing = await vault.load(accountId);
        const grant = await oauth.complete(accountId, callbackUrl, stateKey);
        if (existing && existing.canvasUserId !== grant.canvasUserId) {
          // A fresh grant for a different campus account is never installed.
          await oauth.revoke(grant);
          throw new CanvasAccountError("account_mismatch");
        }
        await vault.save(accountId, grant);
        return { connected: true as const, canvasUserId: grant.canvasUserId };
      }),

    status: (principal: CanvasAppPrincipal | null) =>
      perform(principal, async accountId => {
        const grant = await vault.load(accountId);
        return { connected: grant !== null, canvasUserId: grant?.canvasUserId ?? null };
      }),

    courses: (principal: CanvasAppPrincipal | null, expectedUserId?: number) =>
      read(principal, () => api => api.listCourses(), expectedUserId),

    assignments: (principal: CanvasAppPrincipal | null, id: unknown, expectedUserId?: number) =>
      read(principal, () => {
        const course = courseId(id);
        return api => api.listAssignments(course);
      }, expectedUserId),

    events: (principal: CanvasAppPrincipal | null, id: unknown, start: string, end: string, expectedUserId?: number) =>
      read(principal, () => {
        // Runtime callers may not be TypeScript and must not trigger refresh/read on invalid windows.
        const utcDay = (v: unknown) => {
          if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new CanvasAccountError("invalid_request");
          const time = Date.parse(v);
          if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== v) {
            throw new CanvasAccountError("invalid_request");
          }
          return time;
        };
        const span = utcDay(end) - utcDay(start);
        if (span < 0 || span > 200 * 86_400_000) throw new CanvasAccountError("invalid_request");
        const course = courseId(id);
        return api => api.listCalendarEvents(course, start, end);
      }, expectedUserId),

    disconnect: (principal: CanvasAppPrincipal | null, expectedUserId?: number) =>
      perform(principal, async accountId => {
        let grant = await vault.load(accountId);
        if (grant && expectedUserId !== undefined && expectedUserId !== grant.canvasUserId) {
          throw new CanvasAccountError("account_mismatch");
        }
        oauth.cancel(accountId);
        if (grant) {
          const refreshed = grant.expiresAt <= now() + REFRESH_MARGIN;
          if (refreshed) grant = await refresh(accountId, grant);
          try { await oauth.revoke(grant); }
          catch (error) {
            if (refreshed || !(error instanceof CanvasOAuthError)
                || error.code !== "authorization_expired") throw error;
            await oauth.revoke(await refresh(accountId, grant));
          }
          // A transient provider failure leaves the confidential grant for explicit retry.
          await vault.clear(accountId);
        }
        return { disconnected: true as const };
      }),
  };
}
