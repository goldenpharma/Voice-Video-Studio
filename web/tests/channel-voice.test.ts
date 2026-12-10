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

const { saveChannelAction } = await import("@/app/(app)/channels/actions");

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

const VOICE = "aaaaaaaa-0000-4000-8000-000000000001";
const TAMIL = "aaaaaaaa-0000-4000-8000-000000000002";

beforeEach(() => {
  db = new FakeDb();
  db.rows("channels").push({ ...base, seed: null });
  db.rows("voices").push(
    { id: VOICE, provider: "kokoro", provider_voice_id: "am_michael", name: "Michael", language: "en-US", enabled: true, is_clone: false },
    { id: TAMIL, provider: "sarvam", provider_voice_id: "anushka", name: "Anushka", language: "ta", enabled: true, is_clone: false },
  );
  role = "owner";
});

describe("channel default voice (Phase 4 picker)", () => {
  it("saves a voice from the list and clears it again", async () => {
    expect(await saveChannelAction("handset-graveyard", { ...channelToForm(base), default_voice_id: VOICE })).toEqual({ ok: true, message: "Saved." });
    expect(db.rows("channels")[0]!.default_voice_id).toBe(VOICE);
    expect((await saveChannelAction("handset-graveyard", { ...channelToForm(base), default_voice_id: null })).ok).toBe(true);
    expect(db.rows("channels")[0]!.default_voice_id).toBeNull();
  });

  it("refuses an unknown voice or one in another language", async () => {
    expect(await saveChannelAction("handset-graveyard", { ...channelToForm(base), default_voice_id: "aaaaaaaa-0000-4000-8000-000000000009" })).toEqual({
      ok: false,
      error: "Pick a voice from the list.",
      field: "default_voice_id",
    });
    expect(await saveChannelAction("handset-graveyard", { ...channelToForm(base), default_voice_id: TAMIL })).toMatchObject({ ok: false, field: "default_voice_id" });
    expect(await saveChannelAction("handset-graveyard", { ...channelToForm(base), default_voice_id: "not-a-uuid" })).toMatchObject({ ok: false, field: "default_voice_id" });
  });
});
