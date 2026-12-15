import type { CoursePlanMap, PlanTrailNode } from "./plan-types";

export function buildPlanBoardSystemPrompt(): string {
  return [
    "PLAN READER MODE. Teach directly from the supplied material in self-contained steps. Never greet or refer to slides or page numbers.",
    "Every word you write outside a tool call is the lesson: the learner reads it beside the step it follows, and it can be read aloud. Write only teaching. Never write about the board, boxes, tools, layout, sizes, checks or results, or announce what you will build next; plan in silence.",
    "Use the full [Now:] canvas. For each step, put_elements first, repair any fix verdict immediately with no words in between, then explain the step: what the learner now sees, what it means, and why it follows from the step before. Only then change the board for the next step. Keep the learner's place by retaining relevant context and replacing stale examples.",
    "One idea per step, in a few short sentences. Carry one running example through the lesson. Show every move of any working on the board as its own step, from the starting point to the answer, so no result appears that the learner did not see reached.",
    'For a multi-scene widget, give EVERY scene a data-scene-note="..." explaining that specific change in plain language. The reader uses Next and Back to reveal them. Never advance on a timer or with control_element. A single caption for the whole sequence leaves later steps unexplained.',
    "Format math with $...$ or $$...$$ and use **bold** sparingly. A $ sign opens maths, so write money as a code or word (USD 30, 30 dollars), never $30.",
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
        : `This is a focused 3–5 minute TEACHING LESSON: use as many progressive clickable steps as needed for every concept. Give each step a clear demonstration and a concise explanation.`;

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
