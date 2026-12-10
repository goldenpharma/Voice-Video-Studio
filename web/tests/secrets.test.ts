import { afterEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createVault, decryptSecret, encryptSecret, lastFour, loadEncryptionKey, type SecretRow, type SecretStore } from "@/lib/secrets";

const KEY = randomBytes(32);
const PLAIN = "sk_live_THIS-IS-A-VERY-SECRET-KEY-4f2a";

function memoryStore() {
  const rows = new Map<string, SecretRow>();
  const store: SecretStore = {
    async upsert(row) {
      rows.set(row.name, { ...row, updated_at: row.updated_at ?? new Date().toISOString() } as SecretRow);
    },
    async get(name) {
      return rows.get(name) ?? null;
    },
    async remove(name) {
      rows.delete(name);
    },
    async listMeta() {
      return [...rows.values()].map(({ name, last4, updated_at }) => ({ name, last4, updated_at }));
    },
  };
  return { store, rows };
}

afterEach(() => vi.restoreAllMocks());

describe("key vault", () => {
  it("round-trips with AES-256-GCM and detects tampering", () => {
    const sealed = encryptSecret(PLAIN, KEY);
    expect(decryptSecret(sealed, KEY)).toBe(PLAIN);
    sealed.ciphertext[0] = sealed.ciphertext[0]! ^ 0xff;
    expect(() => decryptSecret(sealed, KEY)).toThrow();
  });

  it("never stores, returns or logs the plain key", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    const { store, rows } = memoryStore();
    const vault = createVault(store, () => KEY);

    const saved = await vault.save("elevenlabs_api_key", PLAIN, "u1");
    const status = await vault.status();

    const everything = JSON.stringify({ saved, status, rows: [...rows.values()] });
    expect(everything).not.toContain(PLAIN);
    expect(everything).not.toContain("VERY-SECRET");
    expect(saved).toEqual({ name: "elevenlabs_api_key", connected: true, last4: "4f2a", savedAt: expect.any(String) });
    const card = status.find((s) => s.name === "elevenlabs_api_key");
    expect(card).toMatchObject({ connected: true, last4: "4f2a" });
    expect(status.find((s) => s.name === "sarvam_api_key")).toMatchObject({ connected: false, last4: null });

    for (const spy of spies) {
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(PLAIN);
    }
    expect(await vault.get("elevenlabs_api_key")).toBe(PLAIN);
  });

  it("removes a key", async () => {
    const { store } = memoryStore();
    const vault = createVault(store, () => KEY);
    await vault.save("sarvam_api_key", PLAIN, null);
    await vault.remove("sarvam_api_key");
    expect(await vault.get("sarvam_api_key")).toBeNull();
  });

  it("refuses unknown names and empty keys", async () => {
    const vault = createVault(memoryStore().store, () => KEY);
    await expect(vault.save("golden_pharma_key" as never, PLAIN, null)).rejects.toThrow();
    await expect(vault.save("runpod_api_key", "   ", null)).rejects.toThrow();
  });

  it("shows no last 4 for short values", () => {
    expect(lastFour("abcd")).toBe("");
    expect(lastFour("abcdefghijkl")).toBe("ijkl");
  });

  it("needs a 32-byte unlock key", () => {
    expect(() => loadEncryptionKey(undefined)).toThrow();
    expect(() => loadEncryptionKey(Buffer.alloc(16).toString("base64"))).toThrow();
    expect(loadEncryptionKey(KEY.toString("base64")).length).toBe(32);
  });

  it("is marked server-only so it cannot be imported into a client component", () => {
    const src = readFileSync(path.resolve(__dirname, "../src/lib/secrets.ts"), "utf8");
    expect(src.split("\n")[0]).toBe('import "server-only";');
  });
});
