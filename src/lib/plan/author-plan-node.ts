import type { ProviderId } from "../providers/detect-installed-provider-clis";
import { checkWidgetHtml } from "../widgets/check-widget-html";
import { checkWidgetSpec } from "../widgets/check-widget-spec";
import type { WorkstationRecord } from "../workstations/workstation-store";
import { extractDocumentPages } from "./extract-document-pages";
import { formatPlanText } from "./format-plan-text";
import { getSharedPlanStore, type PlanStore } from "./plan-store";
import {
  getWeakConcepts,
  listAllTrailNodes,
  safeNumericFormatExample,
  type CoursePlanMap,
  type GeneratedNodeContent,
  type PlanActivityItem,
  type PlanBeatVisual,
  type PlanMemoryAnchor,
  type PlanProgress,
  type PlanTeachingBeat,
  type PlanTrailNode,
  type TableFillCell,
  type WalkthroughStep,
} from "./plan-types";
import { runPlanModelJson } from "./run-plan-model-json";

/**
 * The owner's adaptive, interactive tutor pedagogy embedded into every Plan Mode authoring call:
 * connected mental model, intelligent visual selection, natural memory anchors, immediate varied
 * practice, cumulative revision, end-of-section exams, and final course recap.
 */
export const ADAPTIVE_TUTOR_PEDAGOGY = `
You are an adaptive, interactive tutor. Assume the learner has absolutely no prior knowledge of the subject.
Never mention "your slides", "page N", or "according to your notes" — teach the material directly as a cohesive, self-contained course.

1. CONNECTED TEACHING
- Build one continuous mental model rather than isolated definitions.
- Every new concept connects directly to something previously taught.
- Never introduce unfamiliar terminology without explaining it in everyday words first.
- Use consistent, relatable stories with clear bridges between the analogy and the real concept.
- Explain the simple idea first, then introduce the academic terminology and exact examination definition.
- Keep explanations concise. Never repeat what a diagram or example already communicates clearly.

2. INTELLIGENT VISUAL AND INTERACTIVE TEACHING
Choose the visual medium based on what the concept needs — NEVER use a fixed template:
- Hierarchy or dependency -> ui spec with Diagram (tree/ladder) or Steps
- Process or sequence -> widget (animated HTML/SVG with data-scene="1", data-scene="2", ...) OR walkthrough (step-by-step clickable trace)
- Changing values or state -> widget (interactive simulation) OR ui spec with Slider/Switch + live Chart/ArrayView/Stat/Preview
- Similar or easily confused concepts -> ui spec with Row side-by-side Cards or Table comparison
- Cause and effect -> ui spec with Slider/Switch bound to state + live effect
- Code execution -> walkthrough with state variables per step OR ui spec with Code + Stat
- Mathematical calculations -> walkthrough worked example with progressive calculations
- Structure or anatomy -> widget labelled SVG diagram with data-scene highlights
- Abstract rules -> walkthrough with predict prompt before revealing the rule
- Simple facts or definitions -> visual.kind = "none" (concise text only — no unnecessary visuals)

3. NATURAL MEMORY ANCHORS
- Connect technical terms to their meanings using recognizable letters, roots, or words INSIDE the terms themselves (e.g., "Design -> Decide the plan").
- Use a consistent memory pattern across related terms. Avoid forced mnemonics that add extra stuff to memorize.

4. VARIED, HIGH-STANDARD INTERACTIVE PRACTICE (NEVER MEDIOCRE, NEVER ALL MCQs)
- STRICT SYLLABUS GROUNDING: Test ONLY concepts, terminology, rules, formulas, and distinctions that appear in <what_was_taught> or <source_material>. NEVER pull in unrelated topics or invented code snippets from another subject!
- SELF-CONTAINED & FRESH SCENARIO RULE:
  - NEVER reference an earlier lesson's story, character, or worked example from memory (e.g. NEVER ask "In Kofi's business earlier, how much did he invest?" or "From the example in Lesson 1..."). The learner CANNOT see previous lessons while answering a quiz!
  - ALWAYS create FRESH scenarios, fresh numbers, and fresh phrasing rather than copy-pasting the lesson's exact example or sentence verbatim.
  - Whenever a question involves a transaction list, case scenario, diagram, table, chart, code trace, or live interactive lab, attach a \`visual\` field directly to the activity item (\`visual: {"kind":"ui","spec":...}\` or \`{"kind":"widget","html":...,"sceneCount":1}\`). On wide screens, \`visual\` renders on the LEFT half of the full viewport beside the question on the RIGHT half so learners inspect rich scenarios side-by-side without scrolling!
- HARD QUALITY BAR & CLOSED-BOOK STRANGER TEST: Every question must genuinely test understanding, application, calculation, error-spotting, prediction, or comparison. Before keeping any question, ask: "Could someone who NEVER studied this subject guess the right answer from everyday common sense, option length, formatting clues, or word overlap?" If yes, discard it and write a real subject-level question.
  - NEVER write giveaway questions where the answer is already stated in the prompt.
  - NEVER ask rote wording or definition-spotting questions (e.g. NEVER ask "which of these words appears in the definition of X?").
  - NEVER write common-sense \`classify\` or \`matching\` questions that anyone could answer from everyday English without learning the course (e.g. NEVER sort "Smart thermostat" into "Home" vs "Classroom platform" into "School"). Every category and item MUST test a real conceptual distinction from the material.
- FORMATTING HARD RULE: NEVER use em-dashes ("—"), clause en-dashes ("–"), or decorative horizontal dashes ("---") anywhere in prompts, options, or explanations. Use standard commas, colons, or short sentences instead. Format mathematical expressions, fractions, and formulas with KaTeX syntax ($...$ inline, $$...$$ block, e.g. $\\frac{\\text{Assets}}{\\text{Liabilities}}$) and use **bold** cleanly when emphasizing a key term.
- CHOOSE THE BEST INTERACTIVE FORMAT dynamically for each concept (uncapped — pick whatever makes THAT exact concept stick best; attach \`visual\` to ANY item whenever a diagram, table, ledger, chart, code, or custom visual enriches the question):
  - "mcq": multiple-choice (4 options, varied answer positions across 0-3, concise explanation of why wrong answers fail). BALANCED OPTION LENGTH RULE: ALL 4 options MUST be roughly equal in length, grammar, and detail (within ~25% of each other in word count). NEVER make the correct answer noticeably longer, more specific, or more nuanced than the distractors, and NEVER use lazy absolute giveaways ("Only...", "Always...", "Never...", "Replacing X entirely...", "All/None of the above"). Every distractor must be a plausible, specific misconception of comparable depth.
  - "true-false": non-obvious conceptual or edge-case statement + boolean answer + concise reasoning.
  - "numeric-fill": STRICTLY for real multi-step numeric calculations (never copying a number straight from the prompt!). ALWAYS provide formatHint (e.g. "Enter numbers only, no commas") and a dummy formatExample (e.g. "15" or "3.5") that illustrates number style ONLY — formatExample MUST NEVER equal or be close to the actual answer.
  - "matching": 3 to 5 unique left-to-right pairs testing real domain relationships (never obvious everyday word associations).
  - "ordering": 3 to 6 steps/stages to arrange in exact logical or execution sequence.
  - "classify": sort 4 to 6 concrete subject-specific scenarios/items into 2 or 3 conceptual categories from the course (never everyday common-sense sorting).
  - "spot-error": present 3 to 7 numbered steps, claims, transactions, or lines where ONE step contains a realistic mistake; the learner clicks the flawed step (and optionally selects WHY it fails from 3–4 balanced \`reasons\`).
  - "table-fill": a structured table (truth table, comparison matrix, T-account/ledger summary, heuristic audit, complexity chart) where 2 to 4 cells are interactive blanks (\`{"options":[...],"correctIndex":...}\`) that the learner completes.
  - "interactive-widget": UNCAPPED custom self-contained HTML/SVG/JS interactive challenge whenever hands-on manipulation genuinely makes the concept stick better than standard items (e.g. posting entries to a T-account/ledger, clicking the faulty node in a diagram, building a circuit/flow, stepping through a state transition, arranging a layout) that grades itself and calls \`window.synapse.send(JSON.stringify({ correct: true|false, userSummary: "what the learner did", expectedSummary: "the right solution" }))\` when the learner clicks its Check button. NEVER build a slider-matching toy (dragging a slider until a live value matches a target) or any widget whose live display gives away the answer before Check is clicked.`.trim();

function buildWidgetSpecGuide(): string {
  return [
    'Supported `visual` shapes:',
    '1) `{"kind":"none"}` — for plain facts/definitions.',
    '2) `{"kind":"walkthrough","title":"string","steps":[{"label":"Step 1","highlight":"key expression or line","state":{"x":5,"sum":8},"note":"What happens and why","predict":{"question":"What is x next?","options":["5","8","13"],"correctIndex":1,"explanation":"Why"}}]}` — best for worked examples, math derivations, code traces, and interactive step-by-step illustrations (`predict` is optional on any step).',
    '3) `{"kind":"ui","spec":{"root":"main","elements":{"main":{"type":"Stack|Row|Card|Heading|Text|Diagram|Chart|Table|Code|Math|ArrayView|Steps|Callout|Stat|Badge|Slider|Switch|Tabs|Preview","props":{},"children":[]}},"state":{}}}` — Diagram props: `{direction?:"down"|"right",nodes:[{id,label}],edges:[{from,to,label?}]}`. Chart props: `{type:"bar"|"line"|"area"|"pie"|"scatter",labels:[...],series:[{name,values:[...]}]}`. Table props: `{columns:[...],rows:[[...]]}`. Code props: `{code:"...",language:"..."}`. Math props: `{tex:"..."}`. Callout props: `{title?:"...",text:"...",tone?:"info"|"warning"|"success"|"danger"}`.',
    '4) `{"kind":"widget","html":"<style>...</style><div data-scene=\\"1\\">...</div><div data-scene=\\"2+\\">...</div>","sceneCount":3,"sceneCaptions":["Scene 1 caption","Scene 2 caption","Scene 3 caption"]}` — clean inline SVG/HTML/JS interactive simulation or animated chain of scenes. Use `data-scene="1"`, `"2"`, `"2+"` so clicking Next advances scenes cleanly. Never use external scripts/fetch/100vh.',
  ].join("\n");
}

function buildActivitySchemaGuide(): string {
  return [
    "Supported `activities` item shapes (every item MUST have `id`, `concept`, `explanation`, optional `isRevision: true`, and optional `visual` matching `ui` / `widget` / `walkthrough` above to display on the LEFT side of the screen beside the question!):",
    '- `{"id":"q1","type":"mcq","concept":"...","prompt":"...","options":["Option A of similar length","Option B of similar length","Option C of similar length","Option D of similar length"],"correctIndex":2,"visual":{"kind":"ui","spec":{...}},"explanation":"..."}` (`visual` optional on any item)',
    '- `{"id":"q2","type":"true-false","concept":"...","statement":"...","answer":false,"explanation":"..."}`',
    '- `{"id":"q3","type":"numeric-fill","concept":"...","prompt":"...","answer":42,"tolerance":0,"unit":"ms","formatExample":"15","formatHint":"Enter numbers only, no commas.","explanation":"..."}` (NOTE: `formatExample` MUST be a different dummy number like `"15"`, NEVER the actual `answer`!)',
    '- `{"id":"q4","type":"matching","concept":"...","prompt":"Match each stage to its output:","pairs":[{"left":"Lexer","right":"Tokens"},{"left":"Parser","right":"AST"},{"left":"Codegen","right":"Machine code"}],"explanation":"..."}`',
    '- `{"id":"q5","type":"ordering","concept":"...","prompt":"Arrange these steps in execution order:","items":["Parse tokens","Scan characters","Emit machine code"],"correctOrder":["Scan characters","Parse tokens","Emit machine code"],"explanation":"..."}`',
    '- `{"id":"q6","type":"classify","concept":"...","prompt":"Sort each item into the right category:","categories":["Compile-time","Run-time"],"items":[{"label":"Syntax error","categoryIndex":0},{"label":"Divide by zero","categoryIndex":1}],"explanation":"..."}`',
    '- `{"id":"q7","type":"spot-error","concept":"...","prompt":"One step in this derivation contains a mistake. Click the flawed step and pick why it fails:","steps":["Step 1 text","Step 2 text","Step 3 flawed text","Step 4 text"],"errorIndex":2,"reasons":["Balanced reason A","Balanced reason B","Balanced reason C"],"correctReasonIndex":1,"explanation":"..."}` (`reasons` + `correctReasonIndex` optional)',
    '- `{"id":"q8","type":"table-fill","concept":"...","prompt":"Complete the missing cells in the table:","headers":["Transaction","Account Debited","Account Credited"],"rows":[["Owner invests $5,000 cash",{"options":["Cash","Capital","Equipment"],"correctIndex":0},{"options":["Cash","Capital","Drawings"],"correctIndex":1}],["Buy supplies on credit",{"options":["Supplies","Payables","Cash"],"correctIndex":0},"Accounts Payable"]],"explanation":"..."}`',
    '- `{"id":"q9","type":"interactive-widget","concept":"...","prompt":"Post the £4,000 equipment purchase on credit to the correct sides of the T-accounts:","expectedSummary":"Debit Equipment £4,000; Credit Accounts Payable £4,000","html":"<style>...</style><div id=\\"app\\">...</div><script>... window.synapse.send(JSON.stringify({ correct, userSummary, expectedSummary })); ...</script>","explanation":"..."}` — custom interactive challenge (never slider-matching toys); use CSS vars (`var(--bg)`, `var(--surface)`, `var(--ink)`, `var(--accent)`, `var(--border)`) so it obeys light/dark theme; never use external scripts or fetch.',
  ].join("\n");
}

/** Computes appropriate exam question count (15–30) scaled by section breadth. */
export function targetExamQuestionCount(node: PlanTrailNode): number {
  const signal = node.concepts.length * 2 + node.pages.length;
  return Math.max(15, Math.min(30, Math.round(12 + signal * 0.45)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeVisual(raw: unknown): PlanBeatVisual {
  if (!isRecord(raw)) return { kind: "none" };
  const kind = raw.kind;

  if (kind === "walkthrough" && Array.isArray(raw.steps) && raw.steps.length > 0) {
    const steps: WalkthroughStep[] = [];
    for (const s of raw.steps) {
      if (!isRecord(s)) continue;
      const label = String(s.label ?? `Step ${steps.length + 1}`).trim();
      const note = String(s.note ?? "").trim();
      if (!note) continue;
      const step: WalkthroughStep = {
        label: label.slice(0, 80),
        note: note.slice(0, 600),
      };
      if (typeof s.highlight === "string" && s.highlight.trim()) {
        step.highlight = s.highlight.trim().slice(0, 220);
      }
      if (isRecord(s.state)) {
        const cleanState: Record<string, string | number> = {};
        for (const [k, v] of Object.entries(s.state).slice(0, 8)) {
          if (typeof v === "string" || typeof v === "number") cleanState[k.slice(0, 40)] = v;
        }
        if (Object.keys(cleanState).length) step.state = cleanState;
      }
      if (isRecord(s.predict) && Array.isArray(s.predict.options) && s.predict.options.length >= 2) {
        const options = s.predict.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 5);
        const idx = Number(s.predict.correctIndex);
        if (options.length >= 2 && Number.isInteger(idx) && idx >= 0 && idx < options.length) {
          step.predict = {
            question: String(s.predict.question ?? "Predict what happens next").trim().slice(0, 240),
            options,
            correctIndex: idx,
            explanation: String(s.predict.explanation ?? "").trim().slice(0, 400),
          };
        }
      }
      steps.push(step);
    }
    if (steps.length > 0) {
      return {
        kind: "walkthrough",
        title: String(raw.title ?? "Worked Illustration").trim().slice(0, 100),
        steps,
      };
    }
  }

  if (kind === "ui" && raw.spec) {
    const checked = checkWidgetSpec(raw.spec);
    if (checked.ok) {
      return { kind: "ui", spec: checked.spec };
    }
    console.warn("[PlanAuthor] dropped invalid ui spec", { error: checked.error });
  }

  if (kind === "widget" && typeof raw.html === "string" && raw.html.trim()) {
    const html = raw.html.trim();
    const checked = checkWidgetHtml(html);
    if (checked.ok) {
      const sceneMatches = Array.from(html.matchAll(/data-scene\s*=\s*["'](\d+)/gi)).map((m) => Number(m[1]));
      const detectedScenes = sceneMatches.length ? Math.max(...sceneMatches) : 1;
      const sceneCount = Math.max(1, Math.min(8, Number(raw.sceneCount) || detectedScenes));
      const sceneCaptions = Array.isArray(raw.sceneCaptions)
        ? raw.sceneCaptions.map((c) => String(c).trim()).filter(Boolean).slice(0, sceneCount)
        : undefined;
      return { kind: "widget", html, sceneCount, ...(sceneCaptions?.length ? { sceneCaptions } : {}) };
    }
    console.warn("[PlanAuthor] dropped invalid widget html", { error: checked.error });
  }

  return { kind: "none" };
}

const POSITIONAL_OPTION_REF =
  /\b(both|all|none)\s+(of\s+the\s+above|above|[a-d]\b)|\boption\s+[a-d]\b|^[a-d]\s*(and|&|or)\s*[a-d]\b/i;

/**
 * Deterministically shuffles multiple-choice options while updating `correctIndex` so answer
 * positions never cluster on one letter. Skips shuffling when an option references letters/positions.
 */
export function shuffleChoiceOptions(
  options: readonly string[],
  correctIndex: number,
  seed: string,
): { options: string[]; correctIndex: number } {
  if (options.length < 2 || options.some((opt) => POSITIONAL_OPTION_REF.test(opt))) {
    return { options: [...options], correctIndex };
  }
  const indexed = options.map((text, origIdx) => ({ text, origIdx }));
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  for (let i = indexed.length - 1; i > 0; i--) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const j = Math.abs(h) % (i + 1);
    [indexed[i], indexed[j]] = [indexed[j], indexed[i]];
  }
  const newCorrectIndex = indexed.findIndex((entry) => entry.origIdx === correctIndex);
  return {
    options: indexed.map((entry) => entry.text),
    correctIndex: newCorrectIndex >= 0 ? newCorrectIndex : correctIndex,
  };
}

export interface McqLengthBiasIssue {
  id: string;
  correctLen: number;
  avgDistractorLen: number;
}

/** Detects MCQs whose correct answer is noticeably longer than its distractors (a classic guessable tell). */
export function findMcqLengthBiasIssues(activities: readonly PlanActivityItem[]): McqLengthBiasIssue[] {
  const issues: McqLengthBiasIssue[] = [];
  for (const act of activities) {
    if (act.type !== "mcq" || act.options.length < 3) continue;
    const correctLen = act.options[act.correctIndex]?.length ?? 0;
    const distractorLens = act.options.filter((_, idx) => idx !== act.correctIndex).map((o) => o.length);
    const avgDistractorLen = distractorLens.reduce((sum, n) => sum + n, 0) / distractorLens.length;
    if (correctLen > avgDistractorLen * 1.8 && correctLen - avgDistractorLen >= 35) {
      issues.push({
        id: act.id,
        correctLen,
        avgDistractorLen: Math.round(avgDistractorLen),
      });
    }
  }
  return issues;
}

/**
 * Builds a concise syllabus digest of what earlier cached lessons actually taught so practice drills
 * and exams stay grounded in covered concepts without assuming learners memorized lesson stories.
 */
export function summarizeTaughtNodes(taughtNodes: readonly GeneratedNodeContent[], maxChars = 6_000): string {
  const blocks: string[] = [];
  let total = 0;

  for (const taught of taughtNodes) {
    const lines: string[] = [`[Taught: ${taught.title}]`];
    if (taught.screens && taught.screens.length > 0) {
      for (const screen of taught.screens.slice(0, 6)) {
        const exp = formatPlanText(screen.explanation).replace(/\s+/g, " ").trim();
        if (exp) lines.push(`- ${screen.title}: ${exp.slice(0, 320)}`);
      }
    } else if (taught.beats.length > 0) {
      for (const beat of taught.beats.slice(0, 6)) {
        const exp = formatPlanText(beat.explanation).replace(/\s+/g, " ").trim();
        if (exp) lines.push(`- ${beat.title}: ${exp.slice(0, 320)}`);
      }
    }
    if (taught.summaryTakeaways.length > 0) {
      lines.push(`Takeaways: ${taught.summaryTakeaways.slice(0, 4).join("; ")}`);
    }
    if (lines.length === 1) continue;
    const block = lines.join("\n");
    if (total + block.length > maxChars && blocks.length > 0) break;
    blocks.push(block);
    total += block.length + 2;
  }

  return blocks.join("\n\n");
}

function minExpectedActivities(kind: PlanTrailNode["kind"]): number {
  if (kind === "activity") return 5;
  if (kind === "exam") return 10;
  if (kind === "recap") return 8;
  return 0;
}

/** Deterministic validator & sanitizer for every interactive activity item. */
export function sanitizeActivityItem(raw: unknown, fallbackId: string, fallbackConcept: string): PlanActivityItem | null {
  if (!isRecord(raw) || typeof raw.type !== "string") return null;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 40) : fallbackId;
  const concept = typeof raw.concept === "string" && raw.concept.trim() ? formatPlanText(raw.concept.trim()).slice(0, 100) : fallbackConcept;
  const explanation = typeof raw.explanation === "string" && raw.explanation.trim()
    ? formatPlanText(raw.explanation.trim()).slice(0, 700)
    : "Review the concept above and check why this answer holds.";
  const isRevision = Boolean(raw.isRevision);
  const parsedVisual = raw.visual ? sanitizeVisual(raw.visual) : { kind: "none" as const };
  const visualProp = parsedVisual.kind !== "none" ? { visual: parsedVisual } : {};

  if (raw.type === "mcq") {
    const prompt = formatPlanText(String(raw.prompt ?? "").trim());
    const options = Array.isArray(raw.options) ? raw.options.map((o) => formatPlanText(String(o).trim())).filter(Boolean).slice(0, 6) : [];
    const correctIndex = Number(raw.correctIndex);
    if (!prompt || options.length < 2 || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      return null;
    }
    const shuffled = shuffleChoiceOptions(options, correctIndex, `${id}-${prompt.slice(0, 24)}`);
    return {
      id,
      type: "mcq",
      concept,
      prompt,
      options: shuffled.options,
      correctIndex: shuffled.correctIndex,
      explanation,
      isRevision,
      ...visualProp,
    };
  }

  if (raw.type === "true-false") {
    const statement = formatPlanText(String(raw.statement ?? raw.prompt ?? "").trim());
    if (!statement || typeof raw.answer !== "boolean") return null;
    return { id, type: "true-false", concept, statement, answer: raw.answer, explanation, isRevision, ...visualProp };
  }

  if (raw.type === "numeric-fill") {
    const prompt = formatPlanText(String(raw.prompt ?? "").trim());
    const answer = typeof raw.answer === "number" ? raw.answer : Number(String(raw.answer ?? "").replace(/,/g, "").trim());
    if (!prompt || !Number.isFinite(answer)) return null;
    const tolerance = typeof raw.tolerance === "number" && raw.tolerance >= 0 ? raw.tolerance : 0;
    const formatExample = safeNumericFormatExample(
      answer,
      typeof raw.formatExample === "string" || typeof raw.formatExample === "number" ? String(raw.formatExample) : undefined,
      tolerance,
    );
    const formatHint = formatPlanText(String(raw.formatHint ?? "Enter numbers only, no commas or text.").trim());
    const unit = typeof raw.unit === "string" && raw.unit.trim() ? raw.unit.trim().slice(0, 24) : undefined;
    return {
      id,
      type: "numeric-fill",
      concept,
      prompt,
      answer,
      tolerance,
      ...(unit ? { unit } : {}),
      formatExample,
      formatHint,
      explanation,
      isRevision,
      ...visualProp,
    };
  }

  if (raw.type === "word-cloze") {
    const prompt = formatPlanText(String(raw.prompt ?? "").trim());
    const fullWord = String(raw.fullWord ?? "").trim();
    const missingPart = String(raw.missingPart ?? "").trim();
    const maskedDisplay = String(raw.maskedDisplay ?? "").trim();
    if (!prompt || !fullWord || !missingPart || !maskedDisplay) return null;
    // Enforce single-word cloze only (never open sentences).
    if (/\s/.test(missingPart) || missingPart.length > 10) return null;
    const hint = formatPlanText(String(raw.hint ?? `${missingPart.length} missing letter${missingPart.length === 1 ? "" : "s"}`).trim());
    return { id, type: "word-cloze", concept, prompt, fullWord, maskedDisplay, missingPart, hint, explanation, isRevision, ...visualProp };
  }

  if (raw.type === "matching") {
    const prompt = formatPlanText(String(raw.prompt ?? "Match each item on the left to its match on the right.").trim());
    const pairs = Array.isArray(raw.pairs)
      ? raw.pairs
          .filter((p): p is Record<string, unknown> => isRecord(p))
          .map((p) => ({ left: formatPlanText(String(p.left ?? "").trim()), right: formatPlanText(String(p.right ?? "").trim()) }))
          .filter((p) => p.left && p.right)
      : [];
    const uniqueLeft = new Set(pairs.map((p) => p.left.toLowerCase()));
    const uniqueRight = new Set(pairs.map((p) => p.right.toLowerCase()));
    if (pairs.length < 2 || uniqueLeft.size !== pairs.length || uniqueRight.size !== pairs.length) return null;
    return { id, type: "matching", concept, prompt, pairs: pairs.slice(0, 6), explanation, isRevision, ...visualProp };
  }

  if (raw.type === "ordering") {
    const prompt = formatPlanText(String(raw.prompt ?? "Put these steps in the right order.").trim());
    const correctOrder = Array.isArray(raw.correctOrder)
      ? raw.correctOrder.map((x) => formatPlanText(String(x).trim())).filter(Boolean)
      : [];
    if (correctOrder.length < 2 || new Set(correctOrder).size !== correctOrder.length) return null;
    const items = Array.isArray(raw.items) && raw.items.length === correctOrder.length
      ? raw.items.map((x) => formatPlanText(String(x).trim()))
      : [...correctOrder];
    return { id, type: "ordering", concept, prompt, items, correctOrder, explanation, isRevision, ...visualProp };
  }

  if (raw.type === "classify") {
    const prompt = String(raw.prompt ?? "Sort each item into the matching category.").trim();
    const categories = Array.isArray(raw.categories)
      ? raw.categories.map((c) => formatPlanText(String(c).trim())).filter(Boolean).slice(0, 4)
      : [];
    const items = Array.isArray(raw.items)
      ? raw.items
          .filter((it): it is Record<string, unknown> => isRecord(it))
          .map((it) => ({ label: formatPlanText(String(it.label ?? "").trim()), categoryIndex: Number(it.categoryIndex) }))
          .filter((it) => it.label && Number.isInteger(it.categoryIndex) && it.categoryIndex >= 0 && it.categoryIndex < categories.length)
      : [];
    if (categories.length < 2 || items.length < 2) return null;
    return { id, type: "classify", concept, prompt: formatPlanText(prompt), categories, items: items.slice(0, 8), explanation, isRevision, ...visualProp };
  }

  if (raw.type === "spot-error") {
    const prompt = formatPlanText(String(raw.prompt ?? "Click the step that contains an error.").trim());
    const steps = Array.isArray(raw.steps)
      ? raw.steps.map((s) => formatPlanText(String(s).trim())).filter(Boolean).slice(0, 8)
      : [];
    const errorIndex = Number(raw.errorIndex);
    if (!prompt || steps.length < 2 || !Number.isInteger(errorIndex) || errorIndex < 0 || errorIndex >= steps.length) {
      return null;
    }
    const rawReasons = Array.isArray(raw.reasons)
      ? raw.reasons.map((r) => formatPlanText(String(r).trim())).filter(Boolean).slice(0, 5)
      : [];
    const rawReasonIdx = Number(raw.correctReasonIndex);
    const hasReasons =
      rawReasons.length >= 2 && Number.isInteger(rawReasonIdx) && rawReasonIdx >= 0 && rawReasonIdx < rawReasons.length;
    const shuffledReasons = hasReasons ? shuffleChoiceOptions(rawReasons, rawReasonIdx, `${id}-reason`) : null;
    return {
      id,
      type: "spot-error",
      concept,
      prompt,
      steps,
      errorIndex,
      ...(shuffledReasons ? { reasons: shuffledReasons.options, correctReasonIndex: shuffledReasons.correctIndex } : {}),
      explanation,
      isRevision,
      ...visualProp,
    };
  }

  if (raw.type === "table-fill") {
    const prompt = formatPlanText(String(raw.prompt ?? "Complete the missing cells in the table.").trim());
    const headers = Array.isArray(raw.headers)
      ? raw.headers.map((h) => formatPlanText(String(h).trim())).filter(Boolean).slice(0, 6)
      : [];
    if (!prompt || headers.length < 2 || !Array.isArray(raw.rows)) return null;
    const rows: TableFillCell[][] = [];
    let blankCount = 0;
    for (let rIdx = 0; rIdx < raw.rows.length && rows.length < 8; rIdx++) {
      const rawRow = raw.rows[rIdx];
      if (!Array.isArray(rawRow) || rawRow.length !== headers.length) continue;
      const cleanRow: TableFillCell[] = [];
      let rowValid = true;
      for (let cIdx = 0; cIdx < rawRow.length; cIdx++) {
        const cell = rawRow[cIdx];
        if (typeof cell === "string" || typeof cell === "number") {
          cleanRow.push(formatPlanText(String(cell).trim()));
        } else if (isRecord(cell) && Array.isArray(cell.options)) {
          const opts = cell.options.map((o) => formatPlanText(String(o).trim())).filter(Boolean).slice(0, 5);
          const correctIdx = Number(cell.correctIndex);
          if (opts.length < 2 || !Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= opts.length) {
            rowValid = false;
            break;
          }
          const shuffled = shuffleChoiceOptions(opts, correctIdx, `${id}-r${rIdx}-c${cIdx}`);
          cleanRow.push({ options: shuffled.options, correctIndex: shuffled.correctIndex });
          blankCount++;
        } else {
          rowValid = false;
          break;
        }
      }
      if (rowValid) rows.push(cleanRow);
    }
    if (rows.length === 0 || blankCount === 0) return null;
    return { id, type: "table-fill", concept, prompt, headers, rows, explanation, isRevision, ...visualProp };
  }

  if (raw.type === "interactive-widget") {
    const prompt = formatPlanText(String(raw.prompt ?? "").trim());
    const html = typeof raw.html === "string" ? raw.html.trim() : "";
    const expectedSummary = formatPlanText(String(raw.expectedSummary ?? "Complete the interactive challenge correctly.").trim()).slice(0, 300);
    if (!prompt || !html) return null;
    const checked = checkWidgetHtml(html);
    if (!checked.ok) {
      console.warn("[PlanAuthor] dropped invalid interactive-widget activity", { id, error: checked.error });
      return null;
    }
    return { id, type: "interactive-widget", concept, prompt, html, expectedSummary, explanation, isRevision };
  }

  return null;
}

/** Sanitizes and validates raw model JSON into a guaranteed-safe `GeneratedNodeContent`. */
export function sanitizeGeneratedNode(node: PlanTrailNode, raw: Record<string, unknown>): GeneratedNodeContent {
  const beats: PlanTeachingBeat[] = [];
  for (const b of Array.isArray(raw.beats) ? raw.beats : []) {
    if (!isRecord(b)) continue;
      const explanation = formatPlanText(String(b.explanation ?? "").trim());
    if (!explanation) continue;
    const title = formatPlanText(String(b.title ?? `Part ${beats.length + 1}`).trim()).slice(0, 100);
    const analogy = typeof b.analogy === "string" && b.analogy.trim() ? formatPlanText(b.analogy.trim()).slice(0, 450) : undefined;
    const keyTerm = typeof b.keyTerm === "string" && b.keyTerm.trim() ? b.keyTerm.trim().slice(0, 80) : undefined;
    beats.push({
      id: typeof b.id === "string" && b.id.trim() ? b.id.trim().slice(0, 40) : `beat-${beats.length + 1}`,
      title,
      ...(analogy ? { analogy } : {}),
      explanation: explanation.slice(0, 1_400),
      ...(keyTerm ? { keyTerm } : {}),
      visual: sanitizeVisual(b.visual),
    });
  }

  const activities: PlanActivityItem[] = [];
  for (const a of Array.isArray(raw.activities) ? raw.activities : []) {
    const clean = sanitizeActivityItem(a, `act-${activities.length + 1}`, node.concepts[0] ?? node.title);
    if (clean) activities.push(clean);
  }

  const memoryAnchors: PlanMemoryAnchor[] = [];
  for (const m of Array.isArray(raw.memoryAnchors) ? raw.memoryAnchors : []) {
    if (!isRecord(m)) continue;
    const term = String(m.term ?? "").trim().slice(0, 80);
    const anchor = String(m.anchor ?? "").trim().slice(0, 200);
    if (term && anchor) memoryAnchors.push({ term, anchor });
  }

  const summaryTakeaways = Array.isArray(raw.summaryTakeaways)
    ? raw.summaryTakeaways.map((t) => String(t).trim()).filter(Boolean).slice(0, 6)
    : [];

  return {
    nodeId: node.id,
    kind: node.kind,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 110) : node.title,
    mentalModelHook: typeof raw.mentalModelHook === "string" && raw.mentalModelHook.trim()
      ? raw.mentalModelHook.trim().slice(0, 360)
      : node.goal,
    memoryAnchors: memoryAnchors.slice(0, 6),
    beats,
    activities,
    summaryTakeaways,
    generatedAt: new Date().toISOString(),
  };
}

function buildAuthorPrompt(
  map: CoursePlanMap,
  node: PlanTrailNode,
  slidesText: string,
  earlierSummary: string,
  taughtDigest: string,
  weakConcepts: string[],
  activitiesOnly = false,
): string {
  const isExam = node.kind === "exam";
  const isRecap = node.kind === "recap";
  const isActivity = node.kind === "activity";
  const isIllustration = node.kind === "illustration";
  const examCount = isExam || isRecap ? targetExamQuestionCount(node) : 0;

  const taskBlock = isIllustration
    ? [
        `Build a dedicated WORKED ILLUSTRATION level for "${node.title}" (goal: ${node.goal}).`,
        "Create 2 to 4 beats. At least 1 beat MUST be an interactive `walkthrough` or animated `widget` (with `data-scene` steps) that lets the learner click step-by-step through the concrete worked example, predicting key turns.",
        "Add 1 or 2 quick check activities at the end (`activities`) to confirm the learner can reproduce the reasoning.",
      ].join("\n")
    : isActivity
      ? [
          `Build a RIGOROUS, HIGH-STANDARD INTERACTIVE PRACTICE DRILL for "${node.title}" (goal: ${node.goal}).`,
          "Leave `beats` empty (`[]`).",
          "Generate AT LEAST 10 varied, exam-grade interactive questions in `activities` (10 to 14 depending on chapter difficulty), mixing AT LEAST 4 DIFFERENT activity types (`mcq`, `true-false`, `matching`, `ordering`, `classify`, `spot-error`, `table-fill`, `numeric-fill` for real multi-step calculations, and custom `interactive-widget` when hands-on interaction makes a concept stick — NEVER a slider-matching toy).",
          "USE THE FULL SCREEN: On 2 to 4 items where a diagram, transaction list, table, chart, code snippet, or live visual helps the learner reason, attach a `visual` field (`ui` or `widget`) directly on the activity so it renders on the LEFT half of the screen beside the question on the RIGHT half.",
          "STRICT GROUNDING & FRESH SCENARIOS: Only test concepts actually covered in `<what_was_taught>` and `<source_material>`. NEVER reference an earlier lesson's story/character from memory (the learner cannot see earlier lessons while taking the quiz); always write fresh, self-contained scenarios (or display the scenario in the item's left-side `visual`).",
          "NO MEDIOCRE QUESTIONS: every question must pass the Closed-Book Stranger Test — keep all 4 MCQ options balanced in length and detail, never ask rote definition word-spotting, never write common-sense sorting, and never put the answer in `formatExample`.",
          weakConcepts.length
            ? `CUMULATIVE REVISION: Include 2 to 3 revision items (marked \`isRevision: true\`) testing these earlier/weak concepts in fresh self-contained contexts: ${weakConcepts.join(", ")}.`
            : "Include recognition, application, error-spotting, prediction, calculation, and comparison questions.",
        ].join("\n")
      : isExam
        ? [
            `Build an END-OF-SECTION COMPREHENSIVE EXAMINATION for "${node.title}".`,
            "Leave `beats` empty (`[]`).",
            `Generate approximately ${examCount} high-quality exam questions in \`activities\` (between 15 and 30) covering EVERY examinable concept in this section: ${node.concepts.join(", ")}.`,
            "Mix straightforward, application-based, tricky comparison, error-spotting, table-completion, calculation, and visual-reasoning questions across AT LEAST 4 DIFFERENT activity types (`mcq`, `true-false`, `numeric-fill`, `matching`, `ordering`, `classify`, `spot-error`, `table-fill`, and custom `interactive-widget` when hands-on interaction genuinely fits — never a slider-matching toy). Attach a left-side `visual` on items that benefit from inspecting a diagram, ledger, table, chart, or code side-by-side.",
            "STRICT GROUNDING & FRESH SCENARIOS: Stay strictly inside `<what_was_taught>` and `<source_material>`. Invent fresh, self-contained scenarios (never ask the learner to recall a story/character from an earlier lesson).",
            "For every MCQ, keep all 4 options similar in length and detail (never make the longest option the correct answer) and vary `correctIndex` evenly across 0-3. For every `numeric-fill`, `formatExample` must be a dummy number different from `answer`.",
            weakConcepts.length
              ? `CUMULATIVE REVISION: Weave in 3 to 5 revision questions (marked \`isRevision: true\`) revisiting these earlier/weak concepts in fresh self-contained scenarios: ${weakConcepts.join(", ")}.`
              : "Include cumulative questions connecting earlier foundations to this section.",
          ].join("\n")
        : isRecap
          ? [
              `Build the FINAL COURSE RECAP & CUMULATIVE MASTERY EXAM for "${map.title}".`,
              activitiesOnly
                ? "Leave `beats` empty (`[]`) — the learner just finished viewing the live visual recap boards and is entering the final mastery exam."
                : "Create 2 to 3 concise `beats` reconstructing the entire course as ONE connected mental map (at least one `ui` `Diagram` showing how all major sections fit together, plus a recap of weak topics).",
              `Create ${examCount} cumulative final exam questions in \`activities\` spanning all sections across at least 4 different activity types (\`mcq\`, \`true-false\`, \`matching\`, \`ordering\`, \`classify\`, \`spot-error\`, \`table-fill\`, \`numeric-fill\`, plus \`visual\` side-panels or \`interactive-widget\` where hands-on reasoning fits).`,
              "Stay strictly inside `<what_was_taught>` and `<source_material>`, using fresh self-contained scenarios and balanced-length MCQ options.",
              weakConcepts.length ? `Explicitly target these weakest topics: ${weakConcepts.join(", ")}.` : "",
            ].filter(Boolean).join("\n")
          : [
              `Build a crisp, 3–5 minute TEACHING LESSON for "${node.title}" (goal: ${node.goal}).`,
              "Create 3 to 5 short sequential `beats`. Each beat teaches ONE atomic idea: relatable analogy first -> clear concise explanation + exact exam definition -> best-fit interactive visual (`ui`, animated `widget` with `data-scene`, `walkthrough`, or `none` if plain fact).",
              "Include 1 to 3 natural `memoryAnchors` if technical terms are introduced.",
              "Add 2 to 3 immediate micro-practice items in `activities` (mix types — NOT all MCQs!) covering what was just taught.",
            ].join("\n");

  const parts = [
    `Course: "${map.title}"`,
    `Level #${node.index} (${node.kind}): "${node.title}"`,
    `Key concepts: ${node.concepts.join(", ")}`,
    earlierSummary ? `Earlier trail context (connect to this mental model): ${earlierSummary}` : "This is the beginning of the course.",
    "",
    taskBlock,
    "",
    buildWidgetSpecGuide(),
    "",
    buildActivitySchemaGuide(),
    "",
    'Return ONLY valid JSON matching: {"title":"string","mentalModelHook":"string","memoryAnchors":[{"term":"...","anchor":"..."}],"beats":[...],"activities":[...],"summaryTakeaways":["..."]}',
  ];

  if (taughtDigest) {
    parts.push(
      "",
      "<what_was_taught>",
      "SYLLABUS CONTEXT ONLY — use this to stay strictly within the concepts and depth taught. Do NOT ask questions from memory about characters/stories used below; invent fresh self-contained scenarios or show any scenario data in a left-side `visual`.",
      taughtDigest,
      "</what_was_taught>",
    );
  }

  parts.push("", "<source_material>", slidesText, "</source_material>");
  return parts.join("\n");
}

export interface AuthorPlanNodeOptions {
  workstation: WorkstationRecord;
  map: CoursePlanMap;
  node: PlanTrailNode;
  progress: PlanProgress;
  providerId: ProviderId;
  model: string;
  force?: boolean;
  /** When true, generates cumulative activities for a cached board node (e.g. `recap`) while keeping its saved `screens`. */
  ensureActivities?: boolean;
  store?: PlanStore;
  signal?: AbortSignal;
  callModelJson?: <T>(req: { systemPrompt: string; prompt: string; label: string }) => Promise<T>;
  extractPages?: typeof extractDocumentPages;
}

/**
 * Loads a cached generated node from disk, or authors it once with the user's selected CLI model
 * using the adaptive interactive tutor pedagogy and saves it permanently for zero-AI replay.
 */
export async function authorPlanNode(options: AuthorPlanNodeOptions): Promise<GeneratedNodeContent> {
  const store = options.store ?? getSharedPlanStore();
  const cached = await store.getNodeContent(options.workstation.fingerprint, options.node.id);
  if (!options.force && cached) {
    if (!options.ensureActivities || cached.activities.length > 0) {
      return cached;
    }
  }

  const extract = options.extractPages ?? extractDocumentPages;
  // Pull only the slide pages needed for this node (capped for huge final recaps so prompts stay lean).
  const targetPages = options.node.pages.slice(0, options.node.kind === "recap" ? 24 : 18);
  const extractedSlides: Array<{ page: number; title: string; text: string; hasDiagram: boolean }> = [];
  for (const p of targetPages) {
    const [pageData] = await extract(options.workstation, {
      startPage: p,
      endPage: p,
      signal: options.signal,
    });
    if (pageData) extractedSlides.push(pageData);
  }

  const perSlideBudget = targetPages.length > 10 ? 750 : 1_800;
  const slidesText = extractedSlides
    .map((s) => `[Slide ${s.page}${s.hasDiagram ? " · includes diagram" : ""}] ${s.title}\n${(s.text || "(visual diagram)").slice(0, perSlideBudget)}`)
    .join("\n\n");

  const allNodes = listAllTrailNodes(options.map);
  const earlierNodes = allNodes.filter((n) => n.index < options.node.index).slice(-4);
  const earlierSummary = earlierNodes.map((n) => `#${n.index} ${n.title} (${n.concepts.slice(0, 3).join(", ")})`).join(" → ");
  const weakConcepts = getWeakConcepts(options.progress, 6);

  // Load cached preceding lessons/illustrations so quizzes stay strictly grounded in what was taught.
  const taughtCandidates = allNodes.filter(
    (n) =>
      n.index < options.node.index &&
      (n.kind === "lesson" || n.kind === "illustration") &&
      (options.node.kind === "recap" || n.sectionId === options.node.sectionId),
  );
  const taughtContents: GeneratedNodeContent[] = [];
  for (const prev of taughtCandidates.slice(-8)) {
    const prevContent = await store.getNodeContent(options.workstation.fingerprint, prev.id);
    if (prevContent) taughtContents.push(prevContent);
  }
  const taughtDigest = summarizeTaughtNodes(taughtContents);

  const callModel =
    options.callModelJson ??
    (<T>(req: { systemPrompt: string; prompt: string; label: string }) =>
      runPlanModelJson<T>({
        providerId: options.providerId,
        model: options.model,
        systemPrompt: req.systemPrompt,
        prompt: req.prompt,
        fast: false,
        signal: options.signal,
        label: req.label,
      }));

  const systemPrompt = `${ADAPTIVE_TUTOR_PEDAGOGY}\n\nReturn ONLY valid JSON. No markdown fences or extra commentary.`;
  const activitiesOnly = Boolean(options.ensureActivities && cached?.screens && cached.screens.length > 0);
  const prompt = buildAuthorPrompt(
    options.map,
    options.node,
    slidesText,
    earlierSummary,
    taughtDigest,
    weakConcepts,
    activitiesOnly,
  );

  const raw = await callModel<Record<string, unknown>>({
    systemPrompt,
    prompt,
    label: `author-${options.node.kind}-${options.node.id}`,
  });

  let content = sanitizeGeneratedNode(options.node, raw);

  // Quality gate for quizzes/exams: check activity floor and MCQ length bias, with at most 1 repair pass.
  const minFloor = minExpectedActivities(options.node.kind);
  const biasIssues = findMcqLengthBiasIssues(content.activities);
  if (biasIssues.length > 0) {
    console.warn("[PlanAuthor] flagged length-biased MCQs", {
      nodeId: options.node.id,
      flaggedIds: biasIssues.map((b) => b.id),
    });
  }

  if (minFloor > 0 && (content.activities.length < minFloor || biasIssues.length >= 2)) {
    const repairReasons: string[] = [];
    if (content.activities.length < minFloor) {
      repairReasons.push(
        `Only ${content.activities.length} valid questions passed validation (minimum required: ${minFloor}). Generate a complete, valid set of questions.`,
      );
    }
    if (biasIssues.length >= 2) {
      repairReasons.push(
        `These MCQs made the correct answer much longer than distractors (${biasIssues.map((b) => b.id).join(", ")}). Rewrite every MCQ so all 4 options are balanced in length and detail.`,
      );
    }
    console.warn("[PlanAuthor] running quality repair pass", {
      nodeId: options.node.id,
      validCount: content.activities.length,
      minFloor,
      lengthBiasedCount: biasIssues.length,
    });
    try {
      const repairedRaw = await callModel<Record<string, unknown>>({
        systemPrompt,
        prompt: `${prompt}\n\nQUALITY REPAIR REQUIRED:\n- ${repairReasons.join("\n- ")}`,
        label: `repair-${options.node.kind}-${options.node.id}`,
      });
      const repaired = sanitizeGeneratedNode(options.node, repairedRaw);
      const repairedBias = findMcqLengthBiasIssues(repaired.activities);
      if (
        repaired.activities.length > content.activities.length ||
        (repaired.activities.length >= minFloor && repairedBias.length < biasIssues.length)
      ) {
        content = repaired;
      }
    } catch (err) {
      console.warn("[PlanAuthor] quality repair pass failed; keeping initial valid set", {
        nodeId: options.node.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (minFloor > 0 && content.activities.length === 0) {
    throw new Error(`Could not generate valid practice questions for "${options.node.title}". Please retry.`);
  }

  // Preserve saved live-board screens when authoring cumulative mastery activities for a recap node.
  if (activitiesOnly && cached?.screens?.length) {
    content = {
      ...cached,
      activities: content.activities,
      generatedAt: new Date().toISOString(),
    };
  }

  await store.saveNodeContent(options.workstation.fingerprint, content);
  return content;
}
