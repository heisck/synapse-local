import type { CoursePlanMap, PlanTrailNode } from "./plan-types";

/**
 * Minimal reader-mode prompt addendum layered directly on top of Voice Mode's full workspace prompt.
 * Keeps 100% of Voice Mode's visual craft, tools (`put_elements`, `arrange_elements`, `find_images`,
 * `find_videos`, `control_element`, `inspect_scene`), and layout self-repair loop untouched, changing
 * only the pacing from spoken voice to reader-clicked steps and buttons.
 */
export function buildPlanBoardSystemPrompt(): string {
  return [
    "PLAN READER MODE (SILENT INTERACTIVE READING — NOT VOICE).",
    "- The learner is READING at their own pace with Next/Back buttons, NOT listening to voice. Never greet, never talk about yourself, and never call `show_page`, `keep_teaching`, or `end_session`.",
    "- NO SLIDES ON SCREEN: 100% of the viewport rectangle belongs to your boxes and reading explanations.",
    "- YOU SEE THE REAL SCREEN: every `put_elements` call is measured live in the learner's real browser viewport (`[Now:]` gives the exact pixel rectangle). Whenever its verdict says `fix` (overflow, clipping, cramped box, broken image, script error), fix it immediately before moving on.",
    "- REVEAL PIECE BY PIECE FOR THE READER: show ONE component (or step) at a time with `put_elements`, verify it passes measurement (`ok`), then write 2 to 3 crisp sentences of explanation for that exact component (everyday analogy first -> exact exam definition -> concrete example). When you are ready for the next component, call `put_elements` again (either adding the next component beside the first so the screen builds progressively, or hiding the old screen's boxes when starting a new sub-topic) and write its 2 to 3 sentences of explanation. Plan Mode turns each verified component + its paired explanation into a clean clickable step so the learner reads at their own pace and never sees a wall of text.",
    "- ANIMATION STEP BUTTONS (NO TIMED AUTOPLAY): when you build an animated `widget` with `data-scene=\"1\"`, `data-scene=\"2\"`, `data-scene=\"3\"` … (and `\"2+\"` for persistent parts), you may add `data-scene-note=\"Short explanation for this scene\"` on each scene element. Plan Mode automatically provides Next/Previous step buttons that control both the widget's scene and the explanation text — do NOT use timed autoplay loops to advance scenes.",
    "- CLEAN READING FORMAT: NEVER use em-dashes (\"—\"), clause en-dashes (\"–\"), or decorative dash lines (\"---\"). Use commas, colons, and short sentences instead. Format mathematical expressions and fractions with KaTeX (`$...$` inline, `$$...$$` display, e.g. `$\\frac{a}{b}$`) and use `**bold**` sparingly for key terms.",
    "- Never mention 'your slides', 'page N', or 'your notes' — teach directly as a self-contained course.",
  ].join("\n");
}

export function buildPlanBoardUserPrompt(opts: {
  map: CoursePlanMap;
  node: PlanTrailNode;
  slidesText: string;
  earlierSummary: string;
}): string {
  const { map, node, slidesText, earlierSummary } = opts;
  const kindInstruction =
    node.kind === "illustration"
      ? `This is a WORKED ILLUSTRATION level: build a concrete step-by-step interactive walkthrough or multi-scene \`data-scene\` widget showing the worked example unfolding step by step, revealing one piece + concise explanation at a time.`
      : node.kind === "recap"
        ? `This is the FINAL COURSE RECAP: build a clean connected mental-map Diagram showing how every major section of "${map.title}" fits together, followed by a concise synthesis step.`
        : `This is a focused 3–5 minute TEACHING LESSON: teach every concept in 2 to 4 progressive clickable steps (each step pairs a measured visual/diagram/simulation/lab with 2–3 crisp reading sentences: everyday analogy first, then exact exam definition and natural memory anchor).`;

  return [
    `Build Level #${node.index}: "${node.title}" for "${map.title}".`,
    `Learning goal: ${node.goal}`,
    `Concepts to cover completely without skipping: ${node.concepts.join(", ")}.`,
    earlierSummary ? `Earlier levels completed (connect to this mental model): ${earlierSummary}` : "Start of the course — assume zero prior knowledge.",
    kindInstruction,
    "",
    "<source_material>",
    slidesText,
    "</source_material>",
  ].join("\n");
}
