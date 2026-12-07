import { createCipheriv, createDecipheriv, createHmac, createSecretKey, randomBytes, timingSafeEqual, type KeyObject } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { CanvasAccountVault } from "./sjtu-account";
import type { CanvasGrant } from "./sjtu-oauth";

export interface SjtuCanvasVaultKeys {
  /** Keep stable across key rotations; independent of the encryption keys. */
  readonly indexingKey: Uint8Array;
  readonly activeKeyId: string;
  readonly encryptionKeys: ReadonlyMap<string, Uint8Array>;
}

const keyIdPattern = /^[A-Za-z0-9_-]{1,32}$/;
const accountIdPattern = /^[A-Za-z0-9_.:@-]{1,256}$/;
const nonceBytes = 12;
const tagBytes = 16;
const maxCipherBytes = 12_000;
const error = () => new Error("Canvas credential storage unavailable");

function validateKey(value: Uint8Array): Buffer {
  if (!(value instanceof Uint8Array) || value.byteLength !== 32) throw error();
  const bytes = Buffer.from(value);
  if (bytes.every(byte => byte === 0)) throw error();
  return bytes;
}

function cleanGrant(input: CanvasGrant): CanvasGrant {
  const token = (v: unknown): v is string => typeof v === "string" && v.length > 0 &&
    v.length <= 4096 && !/[^!-~]/.test(v);
  if (!input || !Number.isSafeInteger(input.canvasUserId) || input.canvasUserId < 1 ||
      !Number.isSafeInteger(input.expiresAt) || input.expiresAt < 1 ||
      !token(input.accessToken) || !token(input.refreshToken)) throw error();
  // Explicit fields only; an accidental extra field must never be persisted.
  return {
    canvasUserId: input.canvasUserId, accessToken: input.accessToken,
    refreshToken: input.refreshToken, expiresAt: input.expiresAt,
  };
}

/**
 * Single-host server backing store. Open a dedicated private SQLite database
 * and inject separately managed keys. The host owns the database lifetime.
 */
export function createSjtuCanvasVault(database: DatabaseSync, keys: SjtuCanvasVaultKeys): CanvasAccountVault {
  try {
    const indexBytes = validateKey(keys.indexingKey);
    const indexKey = createSecretKey(indexBytes);
    const active = keys.activeKeyId;
    if (!keys.encryptionKeys.has(active) || keys.encryptionKeys.size > 8) throw error();
    const encryption = new Map<string, KeyObject>();
    const material = [indexBytes];
    for (const [id, key] of keys.encryptionKeys) {
      if (typeof id !== "string" || !keyIdPattern.test(id)) throw error();
      const bytes = validateKey(key);
      if (material.some(known => timingSafeEqual(known, bytes))) {
        bytes.fill(0);
        throw error();
      }
      material.push(bytes);
      encryption.set(id, createSecretKey(bytes));
    }
    for (const bytes of material) bytes.fill(0);

    database.exec(`
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS canvas_vault_config_v1 (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        key_check BLOB NOT NULL CHECK(length(key_check) = 32)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS canvas_grants_v1 (
        account_key TEXT PRIMARY KEY CHECK(length(account_key) = 64),
        key_id TEXT NOT NULL CHECK(length(key_id) BETWEEN 1 AND 32),
        nonce BLOB NOT NULL CHECK(length(nonce) = 12),
        tag BLOB NOT NULL CHECK(length(tag) = 16),
        ciphertext BLOB NOT NULL CHECK(length(ciphertext) BETWEEN 1 AND 12000)
      ) STRICT;
    `);

    // Catch an incorrect index key at startup, rather than quietly losing sight
    // of existing grants and falsely reporting a successful disconnect.
    const keyCheck = createHmac("sha256", indexKey).update("study-anchor:canvas:v1:index-check").digest();
    const findCheck = database.prepare("SELECT key_check FROM canvas_vault_config_v1 WHERE singleton=1");
    database.exec("BEGIN IMMEDIATE");
    try {
      const existing = findCheck.get()?.key_check;
      if (existing === undefined) {
        if (database.prepare("SELECT 1 FROM canvas_grants_v1 LIMIT 1").get()) throw error();
        database.prepare("INSERT INTO canvas_vault_config_v1 VALUES (1, ?)").run(keyCheck);
      } else if (!(existing instanceof Uint8Array) || existing.byteLength !== 32 ||
                 !timingSafeEqual(existing, keyCheck)) throw error();
      for (const row of database.prepare("SELECT DISTINCT key_id FROM canvas_grants_v1 LIMIT 9").all()) {
        if (typeof row.key_id !== "string" || !encryption.has(row.key_id)) throw error();
      }
      database.exec("COMMIT");
    } catch {
      database.exec("ROLLBACK");
      throw error();
    }

    const read = database.prepare("SELECT key_id, nonce, tag, ciphertext FROM canvas_grants_v1 WHERE account_key=?");
    const write = database.prepare(`INSERT INTO canvas_grants_v1 (account_key,key_id,nonce,tag,ciphertext)
      VALUES (?,?,?,?,?) ON CONFLICT (account_key) DO UPDATE SET key_id=excluded.key_id,
      nonce=excluded.nonce, tag=excluded.tag, ciphertext=excluded.ciphertext`);
    const remove = database.prepare("DELETE FROM canvas_grants_v1 WHERE account_key=?");

    function index(accountId: string): string {
      if (typeof accountId !== "string" || !accountIdPattern.test(accountId)) throw error();
      return createHmac("sha256", indexKey).update("study-anchor:canvas:v1:account:").update(accountId).digest("hex");
    }
    const aad = (account: string, key: string) => Buffer.from(JSON.stringify(["sjtu-canvas", 1, account, key]));
    function bytes(value: unknown, min: number, max = min): Uint8Array {
      if (!(value instanceof Uint8Array) || value.byteLength < min || value.byteLength > max) throw error();
      return value;
    }

    return {
      async load(accountId) {
        try {
          const account = index(accountId);
          const row = read.get(account);
          if (!row) return null;
          const id = row.key_id;
          if (typeof id !== "string" || !encryption.has(id)) throw error();
          const decipher = createDecipheriv("aes-256-gcm", encryption.get(id)!,
            bytes(row.nonce, nonceBytes), { authTagLength: tagBytes });
          decipher.setAAD(aad(account, id));
          decipher.setAuthTag(bytes(row.tag, tagBytes));
          const plain = Buffer.concat([decipher.update(bytes(row.ciphertext, 1, maxCipherBytes)), decipher.final()]);
          try { return cleanGrant(JSON.parse(plain.toString("utf-8")) as CanvasGrant); }
          finally { plain.fill(0); }
        } catch { throw error(); }
      },
      async save(accountId, input) {
        try {
          const account = index(accountId);
          const nonce = randomBytes(nonceBytes);
          const cipher = createCipheriv("aes-256-gcm", encryption.get(active)!, nonce, { authTagLength: tagBytes });
          cipher.setAAD(aad(account, active));
          const plain = Buffer.from(JSON.stringify(cleanGrant(input)));
          try {
            const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
            write.run(account, active, nonce, cipher.getAuthTag(), ciphertext);
          } finally { plain.fill(0); }
        } catch { throw error(); }
      },
      async clear(accountId) {
        try { remove.run(index(accountId)); }
        catch { throw error(); }
      },
    };
  } catch { throw error(); }
}
