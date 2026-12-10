import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";

// Phase 16 task 8 (rule 15): the direct-upload job is refused by the server while "Audit approved" is off —
// whoever calls it and by whatever road (startJob, sending a stored job again, the jobs route, the retry route).

const SECRET = "a".repeat(64);
let db: FakeDb;
let audit = false;
let fetchSpy: ReturnType<typeof vi.fn>;
const tokenCalls: string[] = [];

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS, audit_approved: audit })) }));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => ({ worker_url: "https://worker.example", worker_shared_secret: SECRET })[name] ?? null),
  secretStatus: vi.fn(async () => []),
}));
vi.mock("@/lib/youtube-oauth", () => ({
  accessTokenFor: vi.fn(async (slug: string) => {
    tokenCalls.push(slug);
    return { ok: true, token: "ya29.ACCESS-SECRET" };
  }),
}));
vi.mock("@/lib/api-member", () => ({ apiMember: vi.fn(async () => ({ id: "m1", role: "owner", display_name: "Sidfiy", email: "o@x.com" })) }));

const jobs = await import("@/lib/jobs");
const route = await import("@/app/api/jobs/route");

const REQ = {
  type: "youtube.upload" as const,
  projectId: null,
  title: "Uploading to YouTube",
  input: { upload_id: "u1", channel_slug: "handset-graveyard", title: "T", publish_at: "2026-12-11T18:30:00.000Z" },
  files: { video: "projects/p/render_full/v.mp4" },
  actor: { id: "m1", name: "Sidfiy" },
};

beforeEach(() => {
  db = new FakeDb();
  audit = false;
  tokenCalls.length = 0;
  fetchSpy = vi.fn(async () => new Response('{"accepted":true}', { status: 202 }));
  vi.stubGlobal("fetch", fetchSpy);
});

describe("youtube.upload is gated on Audit approved", () => {
  it("startJob refuses it with the hand-off message and creates nothing", async () => {
    const r = await jobs.startJob(REQ);
    expect(r).toEqual({ ok: false, reason: "failed", message: jobs.AUDIT_OFF_MESSAGE });
    expect(db.rows("jobs")).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(tokenCalls).toHaveLength(0);
  });

  it("a stored job is not sent (retry, or sent again later) once the switch is off", async () => {
    audit = true;
    const r = await jobs.startJob(REQ);
    expect(r.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    // The token travels sealed, never in the stored job.
    expect(JSON.stringify(db.rows("jobs"))).not.toContain("ya29");
    // Defence in depth: the signed request says "audit approved"; the stored job does not.
    const sentBody = JSON.parse(String((fetchSpy.mock.calls[0] as unknown as [string, { body: string }])[1].body));
    expect(sentBody.input.audit_approved).toBe(true);
    expect(JSON.stringify(db.rows("jobs"))).not.toContain("audit_approved");
    audit = false;
    fetchSpy.mockClear();
    tokenCalls.length = 0;
    const sent = await jobs.sendJob(db.rows("jobs")[0] as never);
    expect(sent).toEqual({ ok: false, code: "audit_off" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(tokenCalls).toHaveLength(0);
  });

  it("a flag in the stored input is never passed on: sendJob sets it only after its own check", async () => {
    audit = true;
    const r = await jobs.startJob({ ...REQ, input: { ...REQ.input, audit_approved: false } });
    expect(r.ok).toBe(true);
    const sentBody = JSON.parse(String((fetchSpy.mock.calls[0] as unknown as [string, { body: string }])[1].body));
    expect(sentBody.input.audit_approved).toBe(true); // set by sendJob after its own check, not copied from input
    audit = false;
    fetchSpy.mockClear();
    expect(await jobs.sendJob(db.rows("jobs")[0] as never)).toEqual({ ok: false, code: "audit_off" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("the jobs route will not start it for anyone, even the owner with the switch on", async () => {
    for (const on of [false, true]) {
      audit = on;
      const res = await route.POST(new Request("https://studio.example.com/api/jobs", { method: "POST", body: JSON.stringify({ type: "youtube.upload", input: REQ.input }) }) as never);
      expect(res.status).toBe(400);
    }
    expect(db.rows("jobs")).toHaveLength(0);
  });

  it("with the switch on, the request carries the fresh access token sealed (not in plain text)", async () => {
    audit = true;
    await jobs.startJob(REQ);
    expect(tokenCalls).toEqual(["handset-graveyard"]);
    const body = String(fetchSpy.mock.calls[0]![1]!.body);
    expect(body).not.toContain("ya29");
    expect(JSON.parse(body).sealed_keys).toBeTruthy();
  });
});
