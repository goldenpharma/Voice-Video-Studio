import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/*
 * Signing and sealing shared with the worker (worker/studio_worker/common/protocol.py).
 * Both sides must give the same answers for shared/protocol-vectors.json.
 *
 * - Keys: K_sign = HKDF-SHA256(S, info "dhamaka-sign"), K_seal = HKDF-SHA256(S, info "dhamaka-seal"),
 *   32 bytes, no salt. S is the shared secret as pasted (trimmed), as UTF-8 bytes.
 * - Signature: hex HMAC-SHA256(K_sign, timestamp + "." + raw body); refused when the time differs by
 *   more than 300 seconds or the signature is wrong (constant-time compare).
 * - Sealed keys: base64(iv[12] || ciphertext || tag[16]), AES-256-GCM with K_seal and the job id as
 *   associated data, so sealed keys only open for the job they were sent with.
 */

export const MAX_SKEW_SECONDS = 300;
export const HEADER_TIMESTAMP = "x-studio-timestamp";
export const HEADER_SIGNATURE = "x-studio-signature";

export type ProtocolKeys = { sign: Buffer; seal: Buffer };

function hkdf(secret: Buffer, info: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), Buffer.from(info, "utf8"), 32));
}

export function deriveKeys(sharedSecret: string): ProtocolKeys {
  const s = Buffer.from(sharedSecret.trim(), "utf8");
  if (s.length === 0) throw new Error("Empty shared secret");
  return { sign: hkdf(s, "dhamaka-sign"), seal: hkdf(s, "dhamaka-seal") };
}

export function sign(kSign: Buffer, timestamp: string | number, body: string | Buffer): string {
  return createHmac("sha256", kSign)
    .update(`${timestamp}.`, "utf8")
    .update(typeof body === "string" ? Buffer.from(body, "utf8") : body)
    .digest("hex");
}

export function signedHeaders(kSign: Buffer, body: string, nowSeconds = Math.floor(Date.now() / 1000)): Record<string, string> {
  const ts = String(nowSeconds);
  return { "X-Studio-Timestamp": ts, "X-Studio-Signature": sign(kSign, ts, body), "Content-Type": "application/json" };
}

export type VerifyFailure = "missing" | "old_timestamp" | "bad_signature";

/** Null when the request is genuine, else the reason it is refused. */
export function verify(
  kSign: Buffer,
  timestamp: string | null | undefined,
  signature: string | null | undefined,
  body: string | Buffer,
  nowSeconds = Math.floor(Date.now() / 1000),
): VerifyFailure | null {
  if (!timestamp || !signature) return "missing";
  if (!/^\d{1,12}$/.test(timestamp)) return "bad_signature";
  if (Math.abs(nowSeconds - Number(timestamp)) > MAX_SKEW_SECONDS) return "old_timestamp";
  const expected = Buffer.from(sign(kSign, timestamp, body), "utf8");
  const given = Buffer.from(signature.trim().toLowerCase(), "utf8");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return "bad_signature";
  return null;
}

export function seal(kSeal: Buffer, jobId: string, payload: Record<string, string>, iv: Buffer = randomBytes(12)): string {
  const cipher = createCipheriv("aes-256-gcm", kSeal, iv);
  cipher.setAAD(Buffer.from(jobId, "utf8"));
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]).toString("base64");
}

/** Only used by tests and the local check; the app itself never needs to open sealed keys. */
export function unseal(kSeal: Buffer, jobId: string, sealed: string): Record<string, string> {
  const raw = Buffer.from(sealed, "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ct = raw.subarray(12, raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", kSeal, iv);
  decipher.setAAD(Buffer.from(jobId, "utf8"));
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8")) as Record<string, string>;
}
