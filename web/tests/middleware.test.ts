import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/middleware";

describe("public paths", () => {
  it.each(["/login", "/setup", "/auth/callback", "/api/cron/purge", "/api/worker/progress", "/api/mcp", "/api/oauth/token", "/api/oauth/register", "/.well-known/oauth-protected-resource/api/mcp", "/.well-known/oauth-authorization-server"])("%s is public", (p) => {
    expect(isPublicPath(p)).toBe(true);
  });
  it.each(["/", "/settings", "/loginx", "/voice", "/api/other", "/oauth/authorize", "/.well-known/other"])("%s needs sign-in", (p) => {
    expect(isPublicPath(p)).toBe(false);
  });
});
