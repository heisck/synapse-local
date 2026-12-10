/**
 * The talker's model per provider (decision 16): each provider's smallest, fastest model, the same ones the teaching
 * evals use (owner, 2026-12-08). A provider not listed has no talker, and its turns stay one-model.
 */
const TALKER_MODELS: Readonly<Record<string, string>> = {
  "claude-code": "haiku",
  codex: "gpt-6-luna",
  antigravity: "gemini-4-hydrogen-low",
  "gemini-cli": "flash-lite",
};

export function pickTalkerModel(providerId: string): string | null {
  return TALKER_MODELS[providerId] ?? null;
}

/** The medium the talker chose, from a brief that starts "medium: …" (up to the first full stop or line end). */
export function readBriefMedium(brief: string): string | null {
  const match = /^\s*medium\s*:\s*([^.\n]{1,60})/i.exec(brief);
  return match ? match[1].trim().toLowerCase() || null : null;
}

/**
 * What the builder is told in a two-model turn: what the learner said, what the voice already said aloud, and the
 * voice's brief. The builder builds first and speaks only about what it built, so the learner hears no repeat and
 * never a description of a box that isn't there yet.
 */
export function describeBuilderTask(learnerWords: string, talkerSaid: string, brief: string): string {
  const medium = readBriefMedium(brief);
  // haiku's talker wrote "nothing to build. Enlarge the text …" with no medium: label (2026-12-09).
  const nothingNew = /^\s*(medium\s*:\s*)?nothing to build\b/i.test(brief);
  // Decision 47: the talker has no tools, so "close the chat" reaches end_session through the builder.
  if (/^\s*(medium\s*:\s*)?end the session\b/i.test(brief)) {
    return [
      learnerWords,
      "",
      `[Synapse's voice already said goodbye aloud: "${talkerSaid.trim()}"]`,
      "[The learner asked to end the session: call end_session now, build nothing and say nothing.]",
    ].join("\n");
  }
  return [
    learnerWords,
    "",
    `[Synapse's voice already answered aloud: "${talkerSaid.trim()}"]`,
    `[Its brief for you: ${brief}]`,
    ...(nothingNew
      ? ["[Nothing new to build: make only the changes the brief names (text size, moving or hiding boxes), or none. Then say at most one short sentence, about what changed.]"]
      : medium ? [`[Medium: ${medium}. Build it as the teaching rules say for that medium.]`] : []),
    "Build what the brief asks now. The screen check outranks the brief: when put_elements says fix, fix it (move, resize or hide a box) even if the brief said to keep boxes as they are.",
    ...(nothingNew ? [] : ["Then, once the boxes are on screen, say one to three short sentences about what they show, pointing with control_element where it helps."]),
    "Don't repeat what the voice said, and don't greet.",
  ].join("\n");
}
