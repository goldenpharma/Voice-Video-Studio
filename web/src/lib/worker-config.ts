import "server-only";
import { getSecret, secretStatus } from "@/lib/secrets";

export type WorkerConfig = { url: string; secret: string };

function localFallback(): WorkerConfig | null {
  if (process.env.WORKER_MODE !== "local") return null;
  const url = process.env.LOCAL_WORKER_URL;
  const secret = process.env.LOCAL_WORKER_SECRET;
  return url && secret ? { url: url.replace(/\/$/, ""), secret } : null;
}

/**
 * Worker address and shared secret, from Settings (studio.secrets). In local development
 * (WORKER_MODE=local) the LOCAL_WORKER_URL / LOCAL_WORKER_SECRET server values are used when nothing is saved.
 * Server only: the secret never goes to the browser.
 */
export async function getWorkerConfig(): Promise<WorkerConfig | null> {
  try {
    const [url, secret] = await Promise.all([getSecret("worker_url"), getSecret("worker_shared_secret")]);
    if (url && secret) return { url: url.trim().replace(/\/$/, ""), secret };
  } catch {
    // Vault not readable (unlock key missing): treat as not connected.
  }
  return localFallback();
}

/** Cheap check for the UI (no decryption): are both worker settings saved? */
export async function workerConnected(): Promise<boolean> {
  if (localFallback()) return true;
  try {
    const st = await secretStatus();
    return st.filter((s) => (s.name === "worker_url" || s.name === "worker_shared_secret") && s.connected).length === 2;
  } catch {
    return false;
  }
}

/** The worker address must be https (http only for a local worker on this computer). */
export function workerUrlProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "The worker address is not a web address. It should start with https://";
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return "The worker address should start with https://";
  return null;
}
