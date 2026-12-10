import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { NotConfiguredError } from "@/lib/env";
import { studioDb } from "@/lib/supabase/service";
import { SECRET_NAMES, isVaultName, type SecretName, type SecretStatus, type VaultName } from "@/lib/secret-names";

/*
 * Key vault (CLAUDE.md rule 8): keys are encrypted with AES-256-GCM before they reach the
 * database, are read back only by server code, and are never returned, logged or sent to the browser.
 */

export type SealedSecret = { ciphertext: Buffer; iv: Buffer; authTag: Buffer };

export function loadEncryptionKey(raw = process.env.STUDIO_KEYS_ENCRYPTION_KEY): Buffer {
  if (!raw) throw new NotConfiguredError("Key encryption");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new NotConfiguredError("Key encryption (needs 32 bytes)");
  return key;
}

export function encryptSecret(plain: string, key: Buffer): SealedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return { ciphertext, iv, authTag: cipher.getAuthTag() };
}

export function decryptSecret(sealed: SealedSecret, key: Buffer): string {
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.iv);
  decipher.setAuthTag(sealed.authTag);
  return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString("utf8");
}

/** Last 4 characters only, and only when the key is long enough that this gives nothing away. */
export function lastFour(plain: string): string {
  return plain.length >= 12 ? plain.slice(-4) : "";
}

// Postgres bytea travels through the REST API as "\x<hex>".
export function toBytea(b: Buffer): string {
  return `\\x${b.toString("hex")}`;
}
export function fromBytea(v: unknown): Buffer {
  if (typeof v !== "string") throw new Error("Unexpected stored value");
  return Buffer.from(v.startsWith("\\x") ? v.slice(2) : v, "hex");
}

export type SecretRow = {
  name: string;
  ciphertext: string;
  iv: string;
  auth_tag: string;
  last4: string;
  updated_at: string;
  updated_by: string | null;
};

/** Storage the vault needs; the real one is the studio.secrets table. */
export type SecretStore = {
  upsert(row: Omit<SecretRow, "updated_at"> & { updated_at?: string }): Promise<void>;
  get(name: VaultName): Promise<Pick<SecretRow, "ciphertext" | "iv" | "auth_tag"> | null>;
  remove(name: VaultName): Promise<void>;
  listMeta(): Promise<Pick<SecretRow, "name" | "last4" | "updated_at">[]>;
};

export function createVault(store: SecretStore, getKey: () => Buffer = () => loadEncryptionKey()) {
  return {
    async save<N extends VaultName>(name: N, plain: string, userId: string | null): Promise<Omit<SecretStatus, "name"> & { name: N }> {
      if (!isVaultName(name)) throw new Error("Unknown key name");
      const value = plain.trim();
      if (!value) throw new Error("The key is empty");
      if (value.length > 8192) throw new Error("The key is too long");
      const sealed = encryptSecret(value, getKey());
      const savedAt = new Date().toISOString();
      const last4 = lastFour(value);
      await store.upsert({
        name,
        ciphertext: toBytea(sealed.ciphertext),
        iv: toBytea(sealed.iv),
        auth_tag: toBytea(sealed.authTag),
        last4,
        updated_at: savedAt,
        updated_by: userId,
      });
      return { name, connected: true, last4, savedAt };
    },

    /** Server only. The plain value must never be returned to the browser or logged. */
    async get(name: VaultName): Promise<string | null> {
      const row = await store.get(name);
      if (!row) return null;
      return decryptSecret(
        { ciphertext: fromBytea(row.ciphertext), iv: fromBytea(row.iv), authTag: fromBytea(row.auth_tag) },
        getKey(),
      );
    },

    async remove(name: VaultName): Promise<void> {
      if (!isVaultName(name)) throw new Error("Unknown key name");
      await store.remove(name);
    },

    /** Connected + last 4 + date only. */
    async status(): Promise<SecretStatus[]> {
      const meta = await store.listMeta();
      return SECRET_NAMES.map((name) => {
        const row = meta.find((m) => m.name === name);
        return { name, connected: Boolean(row), last4: row ? row.last4 || null : null, savedAt: row?.updated_at ?? null };
      });
    },
  };
}

export function dbSecretStore(): SecretStore {
  const db = studioDb();
  return {
    async upsert(row) {
      const { error } = await db.from("secrets").upsert(row, { onConflict: "name" });
      if (error) throw new Error("Could not save the key");
    },
    async get(name) {
      const { data, error } = await db.from("secrets").select("ciphertext, iv, auth_tag").eq("name", name).maybeSingle();
      if (error) throw new Error("Could not read the key");
      return (data as Pick<SecretRow, "ciphertext" | "iv" | "auth_tag"> | null) ?? null;
    },
    async remove(name) {
      const { error } = await db.from("secrets").delete().eq("name", name);
      if (error) throw new Error("Could not remove the key");
    },
    async listMeta() {
      const { data, error } = await db.from("secrets").select("name, last4, updated_at");
      if (error) throw new Error("Could not read key status");
      return (data ?? []) as Pick<SecretRow, "name" | "last4" | "updated_at">[];
    },
  };
}

export const saveSecret = <N extends VaultName>(name: N, plain: string, userId: string | null) =>
  createVault(dbSecretStore()).save(name, plain, userId);
export const getSecret = (name: VaultName) => createVault(dbSecretStore()).get(name);
export const removeSecret = (name: VaultName) => createVault(dbSecretStore()).remove(name);
export const secretStatus = () => createVault(dbSecretStore()).status();
