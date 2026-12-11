// How a lesson moves from one part to the next. The waited keep_teaching answer (workspace-tools) and the page's
// lesson-turn prompt (voice-mode) say the same thing, so this file holds the sentences for both.

// Phase 7 r4 eval: after keep_teaching the model wrote three put_elements calls before a word, and the learner heard
// 8.9 s of silence, so the next part is spoken before its box. Not before any tool call: gpt-6-luna then guessed the
// next slide before show_page and ended its reply on that sentence (l1 eval).
export const NEXT_PART_STARTS_SPOKEN = "turn to the next slide or part, say one short spoken sentence about it before you build any box (a box takes seconds to write, and the learner hears nothing meanwhile), then teach it and call keep_teaching again.";
/** Haiku answered a keep_teaching with "I've taught slides one to six so far … continues from slide seven" and ended (phase 7 eval). */
export const NO_RECAP = "No summary of what you covered: your next words teach the next part.";
/**
 * The prompt of a lesson turn the page starts by itself. It carries the pacing rule too: given only "go on with the
 * lesson", Haiku read the next slide, built its box and cued four scenes before a word, 10 s of silence (r7 eval).
 */
export const KEEP_TEACHING_PROMPT = `(Not spoken: go on with the lesson: ${NEXT_PART_STARTS_SPOKEN} ${NO_RECAP})`;
/**
 * The prompt of a lesson turn after one that only talked (voice-mode). gpt-6-luna's lesson turn re-said the slide it
 * had just taught in one sentence and turned no page (l6 eval); its first turn only promised "I'll start at the
 * beginning." (l7 eval).
 */
export const STALLED_LESSON_PROMPT = `(Not spoken: your last turn only talked and the lesson did not move, so teach the next slide you have not taught yet, now: ${NEXT_PART_STARTS_SPOKEN} ${NO_RECAP})`;
