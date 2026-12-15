/** The lightweight model used for background course mapping. */
const COURSE_MAP_MODELS: Readonly<Record<string, string>> = {
  "claude-code": "haiku",
  codex: "gpt-6-luna",
  antigravity: "gemini-4-hydrogen-low",
  "gemini-cli": "flash-lite",
};

export function pickCourseMapModel(providerId: string): string | null {
  return COURSE_MAP_MODELS[providerId] ?? null;
}
