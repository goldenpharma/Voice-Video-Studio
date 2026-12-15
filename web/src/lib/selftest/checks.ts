import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { studioDb } from "@/lib/supabase/service";
import { getSecret, secretStatus } from "@/lib/secrets";
import { getSettings } from "@/lib/settings";
import { getWorkerConfig } from "@/lib/worker-config";
import { capFor, monthSpend } from "@/lib/meters";
import { AUDIT_GATED_TYPES } from "@/lib/jobs";
import { KEY_CARDS, SECRET_NAMES, type SecretName } from "@/lib/secret-names";
import { formatINR as formatInr } from "@/lib/format";

const SECRET_LABELS: Partial<Record<SecretName, string>> = Object.fromEntries(KEY_CARDS.flatMap((c) => c.fields.map((f) => [f.name, `${c.title} ${f.label}`.replace(/\s+/g, " ")])));

/**
 * The Self-test page's "System checks" (Phase 17). Each one is free: nothing here starts a paid action, and the
 * budget check is a dry run that is refused by the database before anything is written.
 */
export type CheckTone = "pass" | "fail" | "info";
export type SystemCheck = { key: string; label: string; tone: CheckTone; line: string };

const CLEANUP_EVERY_MS = 2 * 3600_000;
const FILE_GRACE_MS = 90 * 60_000;

async function workerCheck(fetchImpl: typeof fetch): Promise<SystemCheck> {
  const label = "Worker reachable";
  const cfg = await getWorkerConfig();
  if (!cfg) return { key: "worker", label, tone: "fail", line: "Not connected yet — add the worker address and secret in Settings." };
  try {
    const started = Date.now();
    const r = await fetchImpl(`${cfg.url.replace(/\/+$/, "")}/health`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return { key: "worker", label, tone: "fail", line: `The worker answered with an error (${r.status}). Check that it is deployed.` };
    return { key: "worker", label, tone: "pass", line: `The worker answered in ${((Date.now() - started) / 1000).toFixed(1)} s.` };
  } catch {
    return { key: "worker", label, tone: "fail", line: "The worker did not answer. It may be asleep or not deployed; press Run checks again in a minute." };
  }
}

async function keysCheck(): Promise<SystemCheck[]> {
  const st = await secretStatus().catch(() => []);
  const saved = st.filter((s) => s.connected && (SECRET_NAMES as readonly string[]).includes(s.name) && s.name !== "worker_url" && s.name !== "worker_shared_secret" && s.name !== "notify_webhook_url");
  const out: SystemCheck[] = [
    {
      key: "keys",
      label: "Connected keys",
      tone: saved.length ? "info" : "info",
      line: saved.length
        ? `Saved: ${saved.map((s) => SECRET_LABELS[s.name] ?? s.name).join(", ")}. Press Test next to each on the Keys tab to see it answer (the Claude test costs a few paise).`
        : "No keys saved yet. Free tools still work; add keys on the Keys tab when you need paid services.",
    },
  ];
  const sarvam = st.some((s) => s.name === "sarvam_api_key" && s.connected);
  out.push({
    key: "tamil",
    label: "Tamil voice (Sarvam)",
    tone: "info",
    line: sarvam ? "Sarvam key saved — test it on the Keys tab before the first Tamil video." : "Not connected yet — add your key in Settings.",
  });
  return out;
}

async function bucketCheck(): Promise<SystemCheck> {
  const label = "Storage bucket reachable";
  try {
    const { error } = await studioDb().bucket().list("projects", { limit: 1 });
    if (error) return { key: "bucket", label, tone: "fail", line: "The studio-media bucket did not answer. Check that it exists and the server key is right." };
    return { key: "bucket", label, tone: "pass", line: "The studio-media bucket answered." };
  } catch {
    return { key: "bucket", label, tone: "fail", line: "The studio-media bucket did not answer. Check that it exists and the server key is right." };
  }
}

async function cleanupCheck(now: Date): Promise<SystemCheck> {
  const label = "Cleanup ran in the last 2 hours";
  const { data } = await studioDb().from("audit_log").select("created_at").eq("action", "cleanup.run").order("created_at", { ascending: false }).limit(1);
  const last = ((data ?? []) as { created_at: string }[])[0]?.created_at;
  if (!last) return { key: "cleanup", label, tone: "fail", line: "The hourly cleanup has not run yet. Check the cron job in Vercel." };
  const ago = now.getTime() - Date.parse(last);
  const mins = Math.max(0, Math.round(ago / 60_000));
  return ago <= CLEANUP_EVERY_MS
    ? { key: "cleanup", label, tone: "pass", line: `Last ran ${mins} min ago.` }
    : { key: "cleanup", label, tone: "fail", line: `Last ran ${Math.round(mins / 60)} hours ago. Check the cron job in Vercel.` };
}

async function oldFilesCheck(now: Date): Promise<SystemCheck> {
  const label = "No file older than its limit";
  const cutoff = new Date(now.getTime() - FILE_GRACE_MS).toISOString();
  const { data, error } = await studioDb().from("media_files").select("id").is("deleted_at", null).lt("expires_at", cutoff).limit(50);
  if (error) return { key: "old_files", label, tone: "fail", line: "Could not read the file list." };
  const n = (data ?? []).length;
  return n === 0
    ? { key: "old_files", label, tone: "pass", line: "Every file is inside its time limit." }
    : { key: "old_files", label, tone: "fail", line: `${n}${n === 50 ? "+" : ""} files are past their delete time. Press “Run cleanup now” on the Files tab.` };
}

type BuildChecks = { schemaScope?: { ok: boolean; problems?: string[] }; uiWords?: { ok: boolean }; bundle?: { ok: boolean }; at?: string };

async function buildChecks(): Promise<BuildChecks | null> {
  try {
    return JSON.parse(await readFile(path.join(process.cwd(), "src/lib/selftest/build-checks.json"), "utf8")) as BuildChecks;
  } catch {
    return null;
  }
}

function schemaCheck(b: BuildChecks | null): SystemCheck {
  const label = "Only the studio area is touched";
  if (!b?.schemaScope) return { key: "schema", label, tone: "info", line: "No build record here. The build checks every query and migration before it finishes." };
  return b.schemaScope.ok
    ? { key: "schema", label, tone: "pass", line: "Build check: every query and migration uses only the studio schema and the studio-media bucket." }
    : { key: "schema", label, tone: "fail", line: `Build check found: ${(b.schemaScope.problems ?? []).slice(0, 2).join("; ")}` };
}

/** Keys never reach the browser: the build stops if a key name shows up in the browser files; live, no saved key is in the page data. */
async function keysHiddenCheck(pageData: string): Promise<SystemCheck> {
  const label = "Keys never appear in the page";
  const leaked: string[] = [];
  for (const name of SECRET_NAMES) {
    const v = await getSecret(name).catch(() => null);
    if (v && v.length >= 8 && pageData.includes(v)) leaked.push(SECRET_LABELS[name] ?? name);
  }
  if (leaked.length) return { key: "keys_hidden", label, tone: "fail", line: `Found in the page data: ${leaked.join(", ")}. Tell the builder.` };
  const b = await buildChecks();
  const build = b?.bundle ? (b.bundle.ok ? "the browser files passed the build's key scan" : "the build's key scan failed") : "the build scans the browser files for keys and stops if it finds one";
  return { key: "keys_hidden", label, tone: b?.bundle && !b.bundle.ok ? "fail" : "pass", line: `No saved key is in this page's data; ${build}.` };
}

/** Dry run: asks the database to reserve ₹1 more than is left this month. It must refuse; nothing is written. */
async function budgetCheck(): Promise<SystemCheck> {
  const label = "Budget stop works";
  const settings = await getSettings();
  const cap = capFor("paid", settings);
  if (cap === null) return { key: "budget", label, tone: "fail", line: "No monthly limit is set. Set one in Settings → Budget." };
  const spent = await monthSpend("paid");
  const over = Math.max(1, Math.round((cap - spent + 1) * 100) / 100);
  const { data, error } = await studioDb().rpc("reserve_spend", {
    p_meter: "paid",
    p_provider: "selftest",
    p_action: "selftest.dry_run",
    p_amount_inr: over,
    p_amount_usd: null,
    p_project: null,
    p_user: null,
  });
  if (error && /cap_reached/.test(String(error.message ?? ""))) {
    return { key: "budget", label, tone: "pass", line: `A ${formatInr(over)} action was refused at the ${formatInr(cap)} limit (dry run — nothing spent).` };
  }
  if (!error && data) {
    // It should never get here; give the reservation straight back so nothing is counted.
    await studioDb().from("cost_ledger").update({ status: "released", settled_at: new Date().toISOString(), note: "Self-test dry run" }).eq("id", String(data));
    return { key: "budget", label, tone: "fail", line: "The database let an action go over the limit. Tell the builder — paid actions are not safe." };
  }
  return { key: "budget", label, tone: "fail", line: "Could not reach the budget check in the database." };
}

async function auditCheck(): Promise<SystemCheck> {
  const label = "Audit switch blocks direct upload";
  const { audit_approved } = await getSettings();
  const gated = AUDIT_GATED_TYPES.includes("youtube.upload");
  if (!gated) return { key: "audit", label, tone: "fail", line: "Direct upload is not behind the audit switch. Tell the builder." };
  return audit_approved
    ? { key: "audit", label, tone: "info", line: "“Audit approved” is ticked, so direct upload is allowed. Untick it in Settings → About to go back to the Studio hand-off." }
    : { key: "audit", label, tone: "pass", line: "“Audit approved” is off, so direct upload is blocked and videos use the Studio hand-off." };
}

export async function runSystemChecks(opts: { fetchImpl?: typeof fetch; now?: Date; pageData?: string } = {}): Promise<SystemCheck[]> {
  const now = opts.now ?? new Date();
  const safe = async (key: string, label: string, fn: () => Promise<SystemCheck | SystemCheck[]>): Promise<SystemCheck[]> => {
    try {
      const r = await fn();
      return Array.isArray(r) ? r : [r];
    } catch {
      return [{ key, label, tone: "fail", line: "This check could not run. Try again." }];
    }
  };
  const b = await buildChecks();
  const parts = await Promise.all([
    safe("worker", "Worker reachable", () => workerCheck(opts.fetchImpl ?? fetch)),
    safe("keys", "Connected keys", keysCheck),
    safe("bucket", "Storage bucket reachable", bucketCheck),
    safe("cleanup", "Cleanup ran in the last 2 hours", () => cleanupCheck(now)),
    safe("old_files", "No file older than its limit", () => oldFilesCheck(now)),
    safe("schema", "Only the studio area is touched", async () => schemaCheck(b)),
    safe("budget", "Budget stop works", budgetCheck),
    safe("audit", "Audit switch blocks direct upload", auditCheck),
  ]);
  const list = parts.flat();
  // Last: the data this page is about to send must not hold any saved key.
  const hidden = await safe("keys_hidden", "Keys never appear in the page", () => keysHiddenCheck((opts.pageData ?? "") + JSON.stringify(list)));
  return [...list, ...hidden];
}
