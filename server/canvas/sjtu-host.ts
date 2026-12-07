import { CANVAS_PAIR_ROOT } from "../../src/shared/canvas-pairing-model";
import { createSjtuCanvasDeviceRoutes } from "./sjtu-device";
import type { DatabaseSync } from "node:sqlite";
import { CanvasAccountError, createSjtuCanvasAccount } from "./sjtu-account";
import { createSjtuCanvasHandler, type CanvasHttpAuth } from "./sjtu-http";
import { CanvasOAuthError, type ApprovedCanvasKey } from "./sjtu-oauth";
import { createSjtuCanvasVault, type SjtuCanvasVaultKeys } from "./sjtu-vault";
import { createSjtuCanvasSessions } from "./sjtu-sessions";

type HostOptions = {
  readonly origin: string;
  readonly approvedKey: ApprovedCanvasKey;
  readonly database: DatabaseSync;
  readonly vaultKeys: SjtuCanvasVaultKeys;
  /** Verify signed browser/desktop sessions and rate-limit at the host boundary. */
  readonly authenticate: (request: Request) => Promise<CanvasHttpAuth | null>;
  readonly fetcher?: (url: string, init: RequestInit) => Promise<Response>;
};

/** Compose the authorized single-process host; does not create a listener. */
export function createSjtuCanvasHost(options: HostOptions) {
  let origin: URL;
  try { origin = new URL(options.origin); }
  catch { throw new CanvasOAuthError("not_configured"); }
  if (origin.protocol !== "https:" || origin.origin !== options.origin || origin.port ||
      options.approvedKey?.redirectUri !== origin.origin + "/integrations/canvas/callback") {
    throw new CanvasOAuthError("not_configured");
  }
  const vault = createSjtuCanvasVault(options.database, options.vaultKeys);
  const account = createSjtuCanvasAccount(options.approvedKey, vault, options.fetcher ?? ((url, init) => fetch(url, init)));
  return createSjtuCanvasHandler(options.origin, account, options.authenticate);
}

const browserRoutes = new Set(["connect", "begin", "callback", "complete", "incomplete"]);
const desktopRoutes = new Set(["status", "courses", "assignments", "events", "disconnect"]);
const root = "/integrations/canvas/";

/** Credentials are bound to a channel and only accepted on that channel's routes. */
export function createSjtuManagedCanvasHost(options: Omit<HostOptions, "authenticate"> & {
  /** Use a dedicated DB outside the Canvas grants store. */
  readonly sessionDatabase: DatabaseSync;
  /** Separate from the grant vault encryption/index keys. */
  readonly sessionIndexKey: Uint8Array;
  /** Required host-scoped ingress quota even for invalid credentials. */
  readonly allowRequest: (request: Request) => Promise<boolean>;
}) {
  if (options.sessionDatabase === options.database || typeof options.allowRequest !== "function")
    throw new CanvasOAuthError("not_configured");
  const sessionKey = Buffer.from(options.sessionIndexKey);
  if ([options.vaultKeys.indexingKey, ...options.vaultKeys.encryptionKeys.values()]
      .some(key => sessionKey.equals(key))) throw new CanvasOAuthError("not_configured");
  const sessions = createSjtuCanvasSessions(options.sessionDatabase, sessionKey);
  const handle = createSjtuCanvasHost({
    ...options,
    async authenticate(request) {
      if (!await options.allowRequest(request)) throw new CanvasAccountError("rate_limited");
      const auth = sessions.authenticate(request);
      const route = new URL(request.url).pathname.slice(root.length);
      if (!auth || !(auth.channel === "browser" ? browserRoutes : desktopRoutes).has(route)) return null;
      return auth;
    },
  });
  const device = createSjtuCanvasDeviceRoutes(options.origin,sessions,options.allowRequest);
  return {
    handle: (request: Request) => new URL(request.url).pathname.startsWith(CANVAS_PAIR_ROOT)
      ? device(request) : handle(request),
    sessions,
  };
}
