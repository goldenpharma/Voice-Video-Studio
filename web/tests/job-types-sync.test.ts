import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JOB_TYPES } from "@/lib/job-types";
import { FAILURE_TEXT_BY_TYPE } from "@/lib/job-errors";

/** The worker's job list (worker/studio_worker/jobs/__init__.py COMPUTE) and the app's must name the same jobs and pools. */
describe("job types on both sides", () => {
  it("every worker job is known to the app with the same pool", () => {
    const py = readFileSync(path.resolve(__dirname, "../../worker/studio_worker/jobs/__init__.py"), "utf8");
    const block = py.slice(py.indexOf("COMPUTE"));
    const worker = Object.fromEntries([...block.matchAll(/"([a-z_]+\.[a-z_]+)":\s*"(cpu|gpu)"/g)].map((m) => [m[1], m[2]]));
    const app = Object.fromEntries(Object.entries(JOB_TYPES).map(([k, v]) => [k, v.compute]));
    expect(worker).toEqual(app);
  });

  it("Claude jobs carry the Claude key and none can be started straight from the browser", () => {
    for (const [type, def] of Object.entries(JOB_TYPES)) {
      if (type.startsWith("llm.")) {
        expect(def.keys).toEqual(["anthropic_api_key"]);
        expect(FAILURE_TEXT_BY_TYPE[type]?.provider_5xx?.what).toBe("Claude did not answer.");
      }
      if (type.startsWith("llm.") || type.startsWith("research.")) expect(def.browserStartable).toBe(false);
    }
  });
});
