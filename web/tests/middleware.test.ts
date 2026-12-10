import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/middleware";

describe("public paths", () => {
  it.each(["/login", "/setup", "/auth/callback", "/api/cron/purge", "/api/worker/progress"])("%s is public", (p) => {
    expect(isPublicPath(p)).toBe(true);
  });
  it.each(["/", "/settings", "/loginx", "/voice", "/api/other"])("%s needs sign-in", (p) => {
    expect(isPublicPath(p)).toBe(false);
  });
});
