import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import type { Member } from "@/lib/members";

let db: FakeDb;
const started: Record<string, unknown>[] = [];
let startOk = true;

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24, budget_cap_inr: 1000 })) }));
vi.mock("@/lib/jobs", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    startJob: vi.fn(async (req: Record<string, unknown>) => {
      started.push(req);
      return startOk ? { ok: true, jobId: "job-1", sent: true } : { ok: false, reason: "not_connected", message: "Not connected yet — add your key in Settings" };
    }),
  };
});

const clone = await import("@/lib/voice-clone");
const { CONSENT_SENTENCE } = await import("@/lib/voice-core");

const OWNER: Member = { id: "m-owner", email: "o@x.com", display_name: "Sidfiy", role: "owner", user_id: "u1", active: true };
const EDITOR: Member = { id: "m-ed", email: "e@x.com", display_name: "Ed", role: "editor", user_id: "u2", active: true };
const VID = "dddddddd-0000-4000-8000-000000000001";
const UPLOAD = `voices/${VID}/upload.wav`;
const good = { voiceId: VID, name: "  My   calm voice ", fileName: "me.wav", bytes: 900_000, path: UPLOAD, consent: true };

beforeEach(() => {
  db = new FakeDb();
  started.length = 0;
  startOk = true;
});

describe("create a voice (rule 9)", () => {
  it("refuses editors", async () => {
    expect(await clone.createClone(EDITOR, good)).toEqual({ ok: false, error: "Only the owner can create a voice." });
    expect(db.rows("voices")).toHaveLength(0);
    expect(started).toHaveLength(0);
  });

  it("refuses without the tick", async () => {
    expect(await clone.createClone(OWNER, { ...good, consent: false })).toEqual({ ok: false, error: "Tick the box to continue" });
    expect(await clone.createClone(OWNER, { ...good, consent: "yes" as unknown as boolean })).toMatchObject({ ok: false });
    expect(db.rows("voices")).toHaveLength(0);
  });

  it("refuses a file in someone else's folder or of the wrong type", async () => {
    expect(await clone.createClone(OWNER, { ...good, path: "voices/other/upload.wav" })).toMatchObject({ ok: false, error: "Upload the recording again." });
    expect(await clone.createClone(OWNER, { ...good, fileName: "me.exe" })).toMatchObject({ ok: false, error: "Use a WAV, MP3 or M4A file." });
    expect(await clone.createClone(OWNER, { ...good, name: " " })).toMatchObject({ ok: false, error: "Give the voice a name." });
  });

  it("stores the exact sentence, who ticked it and when, keeps the voice hidden, and starts the check", async () => {
    const r = await clone.createClone(OWNER, good);
    expect(r).toEqual({ ok: true, voiceId: VID, jobId: "job-1" });
    const v = db.rows("voices")[0]!;
    expect(v).toMatchObject({ id: VID, provider: "chatterbox", is_clone: true, enabled: false, name: "My calm voice", consent_text: CONSENT_SENTENCE, consent_by: OWNER.id, sample_path: UPLOAD });
    expect(CONSENT_SENTENCE).toBe("This is my voice or I have written permission");
    expect(Date.now() - new Date(String(v.consent_at)).getTime()).toBeLessThan(5000);
    expect(db.rows("media_files")[0]).toMatchObject({ path: UPLOAD, retention: "keep", expires_at: null });
    expect(started[0]).toMatchObject({ type: "voice.clone_check", files: { sample: UPLOAD }, input: { voice_row_id: VID } });
  });

  it("removes the voice again when the check cannot start", async () => {
    startOk = false;
    expect(await clone.createClone(OWNER, good)).toMatchObject({ ok: false, error: "Not connected yet — add your key in Settings" });
    expect(db.rows("voices")).toHaveLength(0);
    expect(db.storage.removed).toContain(UPLOAD);
  });
});

describe("the check result", () => {
  const job = { id: "j", type: "voice.clone_check", project_id: null, input: { voice_row_id: VID } } as never;

  it("passed: the clean copy and preview are kept, the voice shows, the raw upload goes", async () => {
    await clone.createClone(OWNER, good);
    await clone.onCloneCheckComplete(job, { ok: true, sample_path: "tools/voice/s.wav", preview_path: "tools/voice/p.mp3" });
    expect(db.rows("voices")[0]).toMatchObject({ enabled: true, sample_path: "tools/voice/s.wav", preview_path: "tools/voice/p.mp3" });
    expect(db.storage.removed).toEqual([UPLOAD]);
  });

  it("failed a check: the voice and its recording are removed", async () => {
    await clone.createClone(OWNER, good);
    await clone.onCloneCheckComplete(job, { ok: false, problems: ["Your recording is 11 seconds. It needs at least 20."] });
    expect(db.rows("voices")).toHaveLength(0);
    expect(db.storage.removed).toContain(UPLOAD);
  });

  it("paths outside the job's folder are not trusted", async () => {
    await clone.createClone(OWNER, good);
    await clone.onCloneCheckComplete(job, { ok: true, sample_path: "projects/x/s.wav", preview_path: "tools/voice/p.mp3" });
    expect(db.rows("voices")).toHaveLength(0);
  });
});

describe("delete voice", () => {
  it("owner only, and only your own voices", async () => {
    await clone.createClone(OWNER, good);
    db.rows("voices").push({ id: "eeeeeeee-0000-4000-8000-000000000001", provider: "kokoro", provider_voice_id: "af_heart", name: "Heart", is_clone: false, enabled: true, language: "en-US" });
    expect(await clone.deleteClone(EDITOR, VID)).toMatchObject({ ok: false, error: "Only the owner can delete a voice." });
    expect(await clone.deleteClone(OWNER, "eeeeeeee-0000-4000-8000-000000000001")).toMatchObject({ ok: false, error: "Only your own voices can be deleted." });
    expect(await clone.deleteClone(OWNER, VID)).toEqual({ ok: true });
    expect(db.rows("voices").map((v) => v.id)).toEqual(["eeeeeeee-0000-4000-8000-000000000001"]);
    expect(db.storage.removed).toContain(UPLOAD);
  });
});
