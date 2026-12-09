import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";

let db: FakeDb;
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ working_files_keep_hours: 24 })) }));
vi.mock("@/lib/auth", () => ({
  requireMember: vi.fn(async () => ({ id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" })),
}));

const { createProjectAction, prepareVoiceoverUploadAction } = await import("@/app/(app)/projects/actions");
const CH = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  db = new FakeDb();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  db.rows("channels").push({ id: CH, slug: "handset-graveyard", name: "Handset Graveyard", default_look: "doodle" });
  db.rpcHandlers.create_project_steps = ({ p_project }) => {
    for (let n = 1; n <= 13; n++) db.rows("project_steps").push({ project_id: p_project, step_no: n, state: "todo" });
  };
});

const base = {
  channelId: CH,
  title: "Every DEAD phone",
  look: "doodle" as const,
  scriptText: "",
  factsAlreadyFixed: "",
  plannedPublishAt: null,
  voiceover: null,
};

describe("create a video", () => {
  it("from a pasted script: project, 13 steps and an activity line", async () => {
    const r = await createProjectAction({ ...base, startMode: "script", scriptText: "One two three." });
    expect(r.ok).toBe(true);
    const p = db.rows("projects")[0]!;
    expect(p).toMatchObject({ title: "Every DEAD phone", start_mode: "script", script_text: "One two three.", created_by: "m2", status: "draft" });
    expect(db.rows("project_steps").filter((s) => s.project_id === p.id)).toHaveLength(13);
    expect(db.rows("project_activity")[0]!.text).toBe("Faizan created this video.");
  });

  it("refuses a script start with no script, and a missing title", async () => {
    expect(await createProjectAction({ ...base, startMode: "script" })).toEqual({ ok: false, error: "Paste the script first.", field: "scriptText" });
    expect(await createProjectAction({ ...base, title: " ", startMode: "research" })).toEqual({ ok: false, error: "Type a working title.", field: "title" });
    expect(db.rows("projects")).toHaveLength(0);
  });

  it("from research: no script needed", async () => {
    const r = await createProjectAction({ ...base, startMode: "research", plannedPublishAt: "2026-12-10T18:30:00.000Z" });
    expect(r.ok).toBe(true);
    expect(db.rows("projects")[0]).toMatchObject({ start_mode: "research", planned_publish_at: "2026-12-10T18:30:00.000Z" });
  });

  it("from an uploaded voiceover: signed upload into the project folder, then the file is recorded", async () => {
    expect(await prepareVoiceoverUploadAction("vo.flac", 1000)).toMatchObject({ ok: false, field: "file" });
    expect(await prepareVoiceoverUploadAction("vo.mp3", 600 * 1024 * 1024)).toMatchObject({ ok: false, error: "This file is over 500 MB. Export a smaller MP3 and try again." });
    const prep = await prepareVoiceoverUploadAction("Final VO.mp3", 5000);
    expect(prep.ok).toBe(true);
    const t = prep.ok ? prep.data! : null!;
    expect(t.path).toMatch(new RegExp(`^projects/${t.projectId}/voiceover/[0-9a-f-]{36}\\.mp3$`));
    expect(t.tusEndpoint).toBe("https://abc.supabase.co/storage/v1/upload/resumable/sign");

    const input = { ...base, startMode: "voiceover" as const, voiceover: { projectId: t.projectId, path: t.path, bytes: 5000, fileName: "Final VO.mp3" } };
    expect(await createProjectAction(input)).toEqual({ ok: false, error: "The voiceover did not finish uploading. Press Resume.", field: "file" });

    db.storage.objects.add(t.path);
    const r = await createProjectAction(input);
    expect(r).toEqual({ ok: true, data: { id: t.projectId } });
    const f = db.rows("media_files")[0]!;
    expect(f).toMatchObject({ path: t.path, kind: "voiceover", retention: "working", project_id: t.projectId, bytes: 5000, content_type: "audio/mpeg" });
    expect(new Date(f.expires_at as string).getTime() - Date.now()).toBeGreaterThan(23.9 * 3600_000);
  });

  it("refuses a voiceover path outside the new project's folder", async () => {
    const pid = "33333333-3333-4333-8333-333333333333";
    const r = await createProjectAction({
      ...base,
      startMode: "voiceover",
      voiceover: { projectId: pid, path: "projects/44444444-4444-4444-8444-444444444444/voiceover/55555555-5555-4555-8555-555555555555.mp3", bytes: 10, fileName: "a.mp3" },
    });
    expect(r).toEqual({ ok: false, error: "Upload the voiceover again.", field: "file" });
  });
});
