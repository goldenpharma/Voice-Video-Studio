import type { SelftestLook } from "./scripts";

/** Titles, description parts and tags for each test video (Phase 17). Chapters come from the real audio (rule 12). */
export type FixtureUpload = { titles: [string, string, string]; why: string; hook: string; cta: string; tags: string[]; hashtags: string[]; pinned: string; words: [string, string, string] };

export const FIXTURE_UPLOADS: Record<SelftestLook, FixtureUpload> = {
  doodle: {
    titles: ["TEST The Pager Network That Went Quiet", "TEST Why Pagers Disappeared", "TEST The Last Beep"],
    why: "Self-test title A.",
    hook: "This is a test video made by the studio self-test. It tells the story of a pager network that slowly went quiet.",
    cta: "This video is only a test of the studio and will not be published.",
    tags: ["self test", "pager", "pager network", "network history", "old technology", "mobile history", "radio paging", "tech history", "studio test"],
    hashtags: ["#selftest"],
    pinned: "Self-test video. Not for publishing.",
    words: ["TEST A", "TEST B", "TEST C"],
  },
  cards: {
    titles: ["TEST Pendulum or Balance Wheel", "TEST Two Ways to Keep Time", "TEST Which Clock Wins"],
    why: "Self-test title A.",
    hook: "This is a test video made by the studio self-test. It compares two ways a clock keeps time.",
    cta: "This video is only a test of the studio and will not be published.",
    tags: ["self test", "clocks", "pendulum clock", "balance wheel", "pocket watch", "how clocks work", "timekeeping", "comparison", "studio test"],
    hashtags: ["#selftest"],
    pinned: "Self-test video. Not for publishing.",
    words: ["TEST A", "TEST B", "TEST C"],
  },
  maps: {
    titles: ["TEST The Road Between Two Harbors", "TEST An Old Coastal Trade Route", "TEST How a Road Made Neighbors"],
    why: "Self-test title A.",
    hook: "This is a test video made by the studio self-test. It follows an old trade road between two harbor towns.",
    cta: "This video is only a test of the studio and will not be published.",
    tags: ["self test", "trade route", "maps", "harbor towns", "old roads", "history", "caravans", "coastal road", "studio test"],
    hashtags: ["#selftest"],
    pinned: "Self-test video. Not for publishing.",
    words: ["TEST A", "TEST B", "TEST C"],
  },
  painted: {
    titles: ["TEST How a Lighthouse Lens Works", "TEST Rings of Glass", "TEST Light Across the Sea"],
    why: "Self-test title A.",
    hook: "This is a test video made by the studio self-test. It explains how a lighthouse lens throws light so far.",
    cta: "This video is only a test of the studio and will not be published.",
    tags: ["self test", "lighthouse", "optics", "lighthouse lens", "rings of glass", "how light bends", "sea history", "lighthouse keeper", "studio test"],
    hashtags: ["#selftest"],
    pinned: "Self-test video. Not for publishing.",
    words: ["TEST A", "TEST B", "TEST C"],
  },
};

/** Bundled files (made once by the builder with ffmpeg): two 20-second abstract screen recordings for the comparison
 * look and three gray 1280×720 placeholder thumbnails saying "TEST A/B/C". Paths are relative to the web app root. */
export const FIXTURE_FILES = {
  recordings: { A: "src/lib/selftest/fixtures/files/recording-A.mp4", B: "src/lib/selftest/fixtures/files/recording-B.mp4" },
  thumbnails: { A: "src/lib/selftest/fixtures/files/thumb-A.png", B: "src/lib/selftest/fixtures/files/thumb-B.png", C: "src/lib/selftest/fixtures/files/thumb-C.png" },
} as const;
