import type { DatabaseSync } from "node:sqlite";
import { createSjtuCanvasAccount } from "./sjtu-account";
import { createSjtuCanvasHandler, type CanvasHttpAuth } from "./sjtu-http";
import { CanvasOAuthError, type ApprovedCanvasKey } from "./sjtu-oauth";
import { createSjtuCanvasVault, type SjtuCanvasVaultKeys } from "./sjtu-vault";

/** Compose the authorized single-process host; does not create a listener. */
export function createSjtuCanvasHost(options: {
  readonly origin: string;
  readonly approvedKey: ApprovedCanvasKey;
  readonly database: DatabaseSync;
  readonly vaultKeys: SjtuCanvasVaultKeys;
  /** Verify signed browser/desktop sessions and rate-limit at the host boundary. */
  readonly authenticate: (request: Request) => Promise<CanvasHttpAuth | null>;
  readonly fetcher?: (url: string, init: RequestInit) => Promise<Response>;
}) {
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
