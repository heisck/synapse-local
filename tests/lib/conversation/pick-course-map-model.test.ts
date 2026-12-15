import { describe, expect, it } from "vitest";
import { pickCourseMapModel } from "@/lib/conversation/pick-course-map-model";

describe("pickCourseMapModel", () => {
  it("picks each provider's smallest model, and none for an unknown provider", () => {
    expect(pickCourseMapModel("claude-code")).toBe("haiku");
    expect(pickCourseMapModel("codex")).toBe("gpt-6-luna");
    expect(pickCourseMapModel("antigravity")).toBe("gemini-4-hydrogen-low");
    expect(pickCourseMapModel("gemini-cli")).toBe("flash-lite");
  });
});
