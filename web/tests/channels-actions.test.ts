import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { channelToForm, type Channel } from "@/lib/channels-core";

let db: FakeDb;
let role: "owner" | "editor" = "editor";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/auth", () => {
  class ForbiddenError extends Error {}
  return {
    ForbiddenError,
    requireOwner: vi.fn(async () => {
      if (role !== "owner") throw new ForbiddenError();
      return { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "O" };
    }),
  };
});

const { saveChannelAction, resetChannelAction } = await import("@/app/(app)/channels/actions");

const base: Channel = {
  id: "c1",
  slug: "handset-graveyard",
  name: "Handset Graveyard",
  handle: "@handsetgraveyard",
  youtube_channel_id: "UCSKdlkmKyOKEVj0amwNn83w",
  language: "en-US",
  made_for_kids: false,
  altered_content: "yes",
  default_look: "doodle",
  script_rules: "Chapters.",
  title_pattern: "Every [DEAD] X",
  title_max_chars: 90,
  title_must_include: [],
  chapter_rules: "",
  min_length_seconds: 480,
  target_min_seconds: 480,
  target_max_seconds: 720,
  min_words: null,
  words_per_minute: 179,
  brand_terms: ["iDEN"],
  default_voice_id: null,
  default_voice_note: "Caspian",
  voice_usually_uploaded: true,
  category_id: 28,
  schedule_time_ist: "00:00:00",
  default_tags: [],
  description_footer: "",
  competitors: [],
  notes: "",
  sort: 1,
  updated_at: "2026-12-09T00:00:00Z",
  updated_by: null,
};

beforeEach(() => {
  db = new FakeDb();
  const { title_pattern, min_length_seconds } = base;
  db.rows("channels").push({ ...base, seed: { title_pattern, min_length_seconds, name: base.name, schedule_time_ist: "00:00:00" } });
});

describe("channel profile actions", () => {
  it("an editor cannot save or reset", async () => {
    role = "editor";
    const form = { ...channelToForm(base), title_pattern: "Changed" };
    expect(await saveChannelAction("handset-graveyard", form)).toEqual({ ok: false, error: "Only the owner can change channel rules." });
    expect((await resetChannelAction("handset-graveyard")).ok).toBe(false);
    expect(db.rows("channels")[0]!.title_pattern).toBe("Every [DEAD] X");
  });

  it("the owner saves a new title pattern and minimum length, then resets", async () => {
    role = "owner";
    const form = { ...channelToForm(base), title_pattern: "Every WORST X", min_length_seconds: 600 };
    expect(await saveChannelAction("handset-graveyard", form)).toEqual({ ok: true, message: "Saved." });
    expect(db.rows("channels")[0]).toMatchObject({ title_pattern: "Every WORST X", min_length_seconds: 600, updated_by: "m1", schedule_time_ist: "00:00" });
    expect((await resetChannelAction("handset-graveyard")).ok).toBe(true);
    expect(db.rows("channels")[0]).toMatchObject({ title_pattern: "Every [DEAD] X", min_length_seconds: 480 });
  });

  it("refuses bad values with a plain message", async () => {
    role = "owner";
    const r = await saveChannelAction("handset-graveyard", { ...channelToForm(base), title_max_chars: 150 });
    expect(r).toEqual({ ok: false, error: "YouTube allows at most 100 characters.", field: "title_max_chars" });
    const r2 = await saveChannelAction("handset-graveyard", { ...channelToForm(base), target_max_seconds: 100 });
    expect(r2).toMatchObject({ ok: false, field: "target_max_seconds" });
    expect(await saveChannelAction("no-such", channelToForm(base))).toEqual({ ok: false, error: "That channel is not here." });
  });
});
