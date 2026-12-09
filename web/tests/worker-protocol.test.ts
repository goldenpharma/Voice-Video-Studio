import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { deriveKeys, seal, sign, signedHeaders, unseal, verify } from "@/lib/worker-protocol";

type Vectors = {
  secret: string;
  k_sign_hex: string;
  k_seal_hex: string;
  signatures: { timestamp: string; body: string; signature: string }[];
  seal: { job_id: string; iv_hex: string; plaintext: string; sealed: string };
};
const vectors = JSON.parse(readFileSync(path.resolve(__dirname, "../../shared/protocol-vectors.json"), "utf8")) as Vectors;

describe("worker protocol (same vectors as the Python worker)", () => {
  const keys = deriveKeys(vectors.secret);

  it("derives the same signing and sealing keys", () => {
    expect(keys.sign.toString("hex")).toBe(vectors.k_sign_hex);
    expect(keys.seal.toString("hex")).toBe(vectors.k_seal_hex);
    expect(deriveKeys(`  ${vectors.secret}\n`).sign.toString("hex")).toBe(vectors.k_sign_hex);
  });

  it("makes the same signatures", () => {
    for (const v of vectors.signatures) expect(sign(keys.sign, v.timestamp, v.body)).toBe(v.signature);
  });

  it("verifies good signatures and refuses wrong, missing and old ones", () => {
    const v = vectors.signatures[0]!;
    const now = Number(v.timestamp);
    expect(verify(keys.sign, v.timestamp, v.signature, v.body, now)).toBeNull();
    expect(verify(keys.sign, v.timestamp, v.signature.toUpperCase(), v.body, now)).toBeNull();
    expect(verify(keys.sign, v.timestamp, v.signature, v.body + " ", now)).toBe("bad_signature");
    expect(verify(deriveKeys("other secret").sign, v.timestamp, v.signature, v.body, now)).toBe("bad_signature");
    expect(verify(keys.sign, v.timestamp, "abc", v.body, now)).toBe("bad_signature");
    expect(verify(keys.sign, null, v.signature, v.body, now)).toBe("missing");
    expect(verify(keys.sign, v.timestamp, v.signature, v.body, now + 301)).toBe("old_timestamp");
    expect(verify(keys.sign, v.timestamp, v.signature, v.body, now - 301)).toBe("old_timestamp");
    expect(verify(keys.sign, v.timestamp, v.signature, v.body, now + 300)).toBeNull();
    expect(verify(keys.sign, "12x", v.signature, v.body, now)).toBe("bad_signature");
  });

  it("seals exactly like the worker and opens only for the same job", () => {
    const s = vectors.seal;
    const payload = JSON.parse(s.plaintext) as Record<string, string>;
    expect(seal(keys.seal, s.job_id, payload, Buffer.from(s.iv_hex, "hex"))).toBe(s.sealed);
    expect(unseal(keys.seal, s.job_id, s.sealed)).toEqual(payload);
    expect(() => unseal(keys.seal, "another-job", s.sealed)).toThrow();
    const fresh = seal(keys.seal, s.job_id, payload);
    expect(fresh).not.toBe(s.sealed);
    expect(unseal(keys.seal, s.job_id, fresh)).toEqual(payload);
  });

  it("signed headers verify", () => {
    const h = signedHeaders(keys.sign, '{"a":1}', 1765300000);
    expect(verify(keys.sign, h["X-Studio-Timestamp"], h["X-Studio-Signature"], '{"a":1}', 1765300010)).toBeNull();
  });
});
