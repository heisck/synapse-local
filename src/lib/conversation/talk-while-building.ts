/**
 * Chunk 34: the learner talks while the next part is being built. The small talker answers aloud at once and the
 * build goes on; only when the talker's brief asks for something new (another box, stop, go back, end the session)
 * is the build stopped and the learner's model told what to do instead.
 */

/** One thing the learner said during a build, and what the voice answered. */
export type BuildAside = { words: string; said: string };

/** True when the talker's brief leaves the running build alone: no brief, or only "nothing to build". */
export function briefKeepsBuild(brief: string | null): boolean {
  if (!brief || !brief.trim()) return true;
  return /^\s*(medium\s*:\s*)?nothing to build[\s.!]*$/i.test(brief);
}

/** What the talker is asked when the learner speaks during a build. */
export function describeAsideForTalker(learnerWords: string): string {
  return [
    learnerWords,
    "",
    "[The tutor is still building the next part of the screen; the learner spoke meanwhile. Answer in one or two short sentences.",
    "If they only commented or asked something quick, write <brief>nothing to build</brief> and the build goes on.",
    "If they want something else shown, or to stop, change or go back, say so in the brief; to end the chat, <brief>end the session</brief>.]",
  ].join("\n");
}

/** Told to the learner's model on its next turn, so it knows what was said while it built. Empty when nothing was. */
export function describeAsidesForBuilder(asides: readonly BuildAside[]): string {
  if (asides.length === 0) return "";
  const lines = asides.map(
    (aside) => `[While you were building, the learner said "${aside.words.trim()}" and the voice answered "${aside.said.trim()}"]`,
  );
  return `\n\n${lines.join("\n")}`;
}
