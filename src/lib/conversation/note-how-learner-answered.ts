/** How a learner's words reached the tutor: said aloud through speech recognition, or typed in the Type box. */
export type LearnerInputVia = "speech" | "keyboard";

/**
 * Puts the app's note on how the learner's words arrived in front of them (owner, 2026-12-15: the tutor must know
 * whether it heard or read the answer, and the learner can't fake that). The note comes first, so text inside the
 * learner's own words that looks like a note is still theirs: the teaching prompt says so.
 */
export function noteHowLearnerAnswered(
  text: string,
  via: LearnerInputVia,
  studying?: { name: string; page: number },
): string {
  if (via === "keyboard") {
    return `(Not spoken: the learner typed this, so its spelling, symbols and code are exactly as they wrote them.)\n\n${text}`;
  }
  // Recognition can turn a course term into a homophone; the document's subject says which one was meant.
  const subject = studying
    ? ` They are studying ${JSON.stringify(studying.name)}, page ${studying.page}: prefer a same-sounding term from that subject over an unrelated dictionary meaning, even if an earlier answer used the wrong spelling.`
    : "";
  return `(Not spoken: the learner said this aloud and speech recognition wrote it down, so names, symbols, code and numbers may be misheard. Take it by its meaning.${subject} If a guess changes your answer, ask briefly.)\n\n${text}`;
}
