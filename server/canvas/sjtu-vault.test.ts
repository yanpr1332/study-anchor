import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { CANVAS_READ_SCOPES } from "./sjtu-oauth";
import { createSjtuCanvasVault } from "./sjtu-vault";
import { createSjtuCanvasHost } from "./sjtu-host";

const firstKey = Buffer.alloc(32, 51), secondKey = Buffer.alloc(32, 89), indexingKey = Buffer.alloc(32, 13);
const keys = { indexingKey, activeKeyId: "first", encryptionKeys: new Map([["first", firstKey]]) };
const rotated = { indexingKey, activeKeyId: "second", encryptionKeys: new Map([["first", firstKey], ["second", secondKey]]) };
const grant = { canvasUserId: 19, accessToken: "fixture-private-access-key",
  refreshToken: "fixture-private-refresh-key", expiresAt: 987654321 };
const alice = "student@example.edu", bob = "other@example.edu";

describe("Canvas confidential server vault", () => {
  it("persists only ciphertext across a reopen, isolates accounts and clears on request", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sa-canvas-vault-"));
    let db: DatabaseSync | undefined;
    try {
      const path = join(dir, "grants.db");
      db = new DatabaseSync(path);
      const vault = createSjtuCanvasVault(db, keys);
      await vault.save(alice, grant);
      await vault.save(bob, { ...grant, canvasUserId: 33, accessToken: "different-user" });
      db.close();
      db = undefined;
      const bytes = readFileSync(path);
      for (const secret of [alice, bob, grant.accessToken, grant.refreshToken, "different-user"]) {
        expect(bytes.includes(Buffer.from(secret))).toBe(false);
      }
      db = new DatabaseSync(path);
      const reopened = createSjtuCanvasVault(db, keys);
      await expect(reopened.load(alice)).resolves.toEqual(grant);
      await reopened.clear(alice);
      await reopened.clear(alice);
      await expect(reopened.load(alice)).resolves.toBeNull();
      await expect(reopened.load(bob)).resolves.toMatchObject({ canvasUserId: 33 });
    } finally {
      db?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects modified or transplanted ciphertext instead of returning the wrong grant", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      const vault = createSjtuCanvasVault(db, keys);
      await vault.save(alice, grant);
      const row = db.prepare("SELECT * FROM canvas_grants_v1").get()!;
      await vault.save(bob, { ...grant, canvasUserId: 33 });
      db.prepare("UPDATE canvas_grants_v1 SET ciphertext=?,nonce=?,tag=? WHERE account_key<>?")
        .run(row.ciphertext, row.nonce, row.tag, row.account_key);
      await expect(vault.load(bob)).rejects.toThrow("Canvas credential storage unavailable");
      db.prepare("UPDATE canvas_grants_v1 SET tag=zeroblob(16) WHERE account_key=?").run(row.account_key);
      await expect(vault.load(alice)).rejects.toThrow("Canvas credential storage unavailable");
      await expect(vault.save("../../outside", grant)).rejects.toThrow("Canvas credential storage unavailable");
    } finally { db.close(); }
  });

  it("reads older encrypted rows during planned key rotation and uses the new key on the next write", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      await createSjtuCanvasVault(db, keys).save(alice, grant);
      expect(() => createSjtuCanvasVault(db, { ...keys, indexingKey: Buffer.alloc(32, 21) }))
        .toThrow("Canvas credential storage unavailable");
      expect(() => createSjtuCanvasVault(db, { ...rotated, encryptionKeys: new Map([["second", secondKey]]) }))
        .toThrow("Canvas credential storage unavailable");
      const vault = createSjtuCanvasVault(db, rotated);
      await expect(vault.load(alice)).resolves.toEqual(grant);
      const before = db.prepare("SELECT nonce FROM canvas_grants_v1").get()?.nonce;
      await vault.save(alice, grant);
      expect(db.prepare("SELECT nonce FROM canvas_grants_v1").get()?.nonce).not.toEqual(before);
      expect(db.prepare("SELECT key_id FROM canvas_grants_v1").get()?.key_id).toBe("second");
      const updated = createSjtuCanvasVault(db, { ...rotated, encryptionKeys: new Map([["second", secondKey]]) });
      await expect(updated.load(alice)).resolves.toEqual(grant);
    } finally { db.close(); }
  });

  it("keeps a confidential grant in the composed host and clears it only after verified provider revocation", async () => {
    const db = new DatabaseSync(":memory:");
    const origin = "https://study.example.edu";
    const base = origin + "/integrations/canvas/";
    try {
      const fetcher = vi.fn()
        .mockResolvedValueOnce(Response.json({
          access_token: grant.accessToken, refresh_token: grant.refreshToken, token_type: "Bearer",
          user: { id: 19 }, expires_in: 3600,
        })).mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      const options = {
        origin, approvedKey: { schoolApprovedScopedKey: true as const, clientId: "71",
          clientSecret: "configured-fixture", redirectUri: base + "callback", scopes: CANVAS_READ_SCOPES },
        database: db, vaultKeys: keys, fetcher,
        async authenticate(request: Request) {
          return request.headers.get("cookie") === "test-session=1"
            ? { channel: "browser" as const, principal: { accountId: alice, sessionId: "fixture" } } : null;
        },
      };
      expect(() => createSjtuCanvasHost({ ...options, origin: "https://wrong.example.edu" })).toThrow("not_configured");
      const host = createSjtuCanvasHost(options);
      const req = (route: string, method = "GET") =>
        new Request(base + route, { method, headers: { cookie: "test-session=1", origin } });
      const start = await host(req("begin", "POST"));
      const state = new URL(start.headers.get("location")!).searchParams.get("state");
      expect((await host(req("callback?state=" + state + "&code=synthetic"))).status).toBe(303);
      const reopened = createSjtuCanvasHost(options);
      const status = await reopened(req("status"));
      expect(await status.json()).toEqual({ connected: true, canvasUserId: 19 });
      expect((await reopened(req("disconnect?canvasUserId=19", "POST"))).status).toBe(502);
      expect((await (await reopened(req("status"))).json()).connected).toBe(true);
      expect((await reopened(req("disconnect?canvasUserId=19", "POST"))).status).toBe(200);
      expect((await (await reopened(req("status"))).json()).connected).toBe(false);
      expect(db.prepare("SELECT count(*) AS n FROM canvas_grants_v1").get()?.n).toBe(0);
    } finally { db.close(); }
  });
});
