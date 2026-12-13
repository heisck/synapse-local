import type { Spec } from "@json-render/core";
import type { CanvasState } from "../workspace/canvas-state";

export type PlanNodeKind = "lesson" | "illustration" | "activity" | "exam" | "recap";

export interface PlanSkippedPage {
  page: number;
  reason: string;
}

export interface PlanTrailNode {
  id: string;
  /** 1-based position along the winding trail. */
  index: number;
  sectionId: string;
  kind: PlanNodeKind;
  title: string;
  goal: string;
  pages: number[];
  concepts: string[];
  hasDiagram: boolean;
  estimatedMinutes: number;
  milestone?: boolean;
}

export interface PlanSection {
  id: string;
  title: string;
  summary: string;
  nodes: PlanTrailNode[];
}

export interface CoursePlanMap {
  version: 1;
  fingerprint: string;
  workstationId: string;
  title: string;
  pageCount: number;
  mappedThroughPage: number;
  status: "building" | "ready" | "error";
  error?: string;
  updatedAt: string;
  sections: PlanSection[];
  skippedPages: PlanSkippedPage[];
}

export interface WalkthroughPredictPrompt {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface WalkthroughStep {
  label: string;
  highlight?: string;
  state?: Record<string, string | number>;
  note: string;
  predict?: WalkthroughPredictPrompt;
}

export type PlanBeatVisual =
  | { kind: "none" }
  | { kind: "ui"; spec: Spec }
  | { kind: "widget"; html: string; sceneCount: number; sceneCaptions?: string[] }
  | { kind: "walkthrough"; title: string; steps: WalkthroughStep[] };

export interface PlanTeachingBeat {
  id: string;
  title: string;
  /** Everyday relatable story/analogy before technical terminology. */
  analogy?: string;
  /** Concise explanation + academic/exam definition. */
  explanation: string;
  keyTerm?: string;
  visual: PlanBeatVisual;
}

export interface PlanMemoryAnchor {
  term: string;
  anchor: string;
}

interface ActivityBase {
  id: string;
  concept: string;
  explanation: string;
  isRevision?: boolean;
  /**
   * Optional rich visual (`ui` CatalogueBox spec, custom `widget`, or `walkthrough`) rendered
   * alongside the question on the left half of wide screens so the learner inspects the scenario,
   * diagram, table, code, or ledger without scrolling.
   */
  visual?: PlanBeatVisual;
}

export interface McqActivity extends ActivityBase {
  type: "mcq";
  prompt: string;
  options: string[];
  correctIndex: number;
}

export interface TrueFalseActivity extends ActivityBase {
  type: "true-false";
  statement: string;
  answer: boolean;
}

export interface NumericFillActivity extends ActivityBase {
  type: "numeric-fill";
  prompt: string;
  answer: number;
  tolerance?: number;
  unit?: string;
  /** Always shown to guide exact numeric entry, e.g. "42" or "3.14". */
  formatExample: string;
  /** E.g. "Enter numbers only, no commas." */
  formatHint: string;
}

export interface WordClozeActivity extends ActivityBase {
  type: "word-cloze";
  prompt: string;
  fullWord: string;
  /** E.g. "c _ m p _ l e r" or "b [ _ ] y". */
  maskedDisplay: string;
  /** Exact missing letters/substring the learner fills in. */
  missingPart: string;
  hint: string;
}

export interface MatchingActivity extends ActivityBase {
  type: "matching";
  prompt: string;
  pairs: Array<{ left: string; right: string }>;
}

export interface OrderingActivity extends ActivityBase {
  type: "ordering";
  prompt: string;
  items: string[];
  correctOrder: string[];
}

export interface ClassifyActivity extends ActivityBase {
  type: "classify";
  prompt: string;
  categories: string[];
  items: Array<{ label: string; categoryIndex: number }>;
}

export interface SpotErrorActivity extends ActivityBase {
  type: "spot-error";
  prompt: string;
  /** Ordered clickable lines, steps, claims, or transactions (3 to 7 items). */
  steps: string[];
  /** 0-based index of the single flawed step. */
  errorIndex: number;
  /** Optional follow-up choices asking why that step is wrong (if omitted, clicking the step grades immediately). */
  reasons?: string[];
  correctReasonIndex?: number;
}

export interface TableFillBlankCell {
  options: string[];
  correctIndex: number;
}

export type TableFillCell = string | TableFillBlankCell;

export interface TableFillActivity extends ActivityBase {
  type: "table-fill";
  prompt: string;
  headers: string[];
  /** Each row aligns with `headers`; plain strings are fixed cells, objects are interactive blank cells. */
  rows: TableFillCell[][];
}

/**
 * Custom interactive challenge built by the model (interactive diagram, balance scale,
 * clickable anatomy, live simulation, T-account builder, code tracer) inside a sandboxed
 * WidgetFrame. Calls `window.synapse.send(JSON.stringify({ correct, userSummary, expectedSummary }))`.
 */
export interface InteractiveWidgetActivity extends ActivityBase {
  type: "interactive-widget";
  prompt: string;
  html: string;
  expectedSummary: string;
}

export type PlanActivityItem =
  | McqActivity
  | TrueFalseActivity
  | NumericFillActivity
  | WordClozeActivity
  | MatchingActivity
  | OrderingActivity
  | ClassifyActivity
  | SpotErrorActivity
  | TableFillActivity
  | InteractiveWidgetActivity;

export interface PlanBoardScreen {
  id: string;
  title: string;
  /** The browser-measured CanvasState built live through put_elements / arrange_elements. */
  canvas: CanvasState;
  /** Concise plain-English reading explanation paired with this screen. */
  explanation: string;
  /** Detected multi-scene widget counts (`data-scene="1"`, `"2"`, ...) for reader step buttons. */
  widgetScenes: Record<string, number>;
}

export interface GeneratedNodeContent {
  nodeId: string;
  kind: PlanNodeKind;
  title: string;
  mentalModelHook: string;
  memoryAnchors: PlanMemoryAnchor[];
  /** Browser-measured live CanvasBoard screens (used by lesson / illustration / recap levels). */
  screens?: PlanBoardScreen[];
  beats: PlanTeachingBeat[];
  activities: PlanActivityItem[];
  summaryTakeaways: string[];
  generatedAt: string;
}

export interface CompletedNodeRecord {
  completedAt: string;
  stars: 1 | 2 | 3;
  scorePercent?: number;
  xpEarned: number;
  missedConcepts: string[];
}

export interface ConceptMasteryRecord {
  correct: number;
  wrong: number;
  lastSeenAt: string;
}

export type CelebrationTier = "lesson" | "activity" | "milestone";

export interface PlanProgress {
  version: 1;
  fingerprint: string;
  xp: number;
  streak: number;
  completedNodes: Record<string, CompletedNodeRecord>;
  conceptStats: Record<string, ConceptMasteryRecord>;
  celebrationCursor: Record<CelebrationTier, number>;
  updatedAt: string;
}

export function createEmptyProgress(fingerprint: string): PlanProgress {
  return {
    version: 1,
    fingerprint,
    xp: 0,
    streak: 0,
    completedNodes: {},
    conceptStats: {},
    celebrationCursor: { lesson: 0, activity: 0, milestone: 0 },
    updatedAt: new Date().toISOString(),
  };
}

/** Returns concepts the learner has missed most recently or most often (for cumulative revision). */
export function getWeakConcepts(progress: PlanProgress, limit = 8): string[] {
  return Object.entries(progress.conceptStats)
    .filter(([, stat]) => stat.wrong > 0)
    .sort((a, b) => {
      const rateA = a[1].wrong / Math.max(1, a[1].correct + a[1].wrong);
      const rateB = b[1].wrong / Math.max(1, b[1].correct + b[1].wrong);
      if (rateB !== rateA) return rateB - rateA;
      return b[1].wrong - a[1].wrong;
    })
    .slice(0, limit)
    .map(([concept]) => concept);
}

/** Flattens all trail nodes across sections in display order. */
export function listAllTrailNodes(map: CoursePlanMap): PlanTrailNode[] {
  return map.sections.flatMap((section) => section.nodes);
}

/**
 * Ensures a numeric-fill formatExample illustrates the expected number format (integer vs decimal,
 * sign) without ever leaking or closely matching the actual answer.
 */
export function safeNumericFormatExample(
  answer: number,
  rawExample?: string | null,
  tolerance = 0,
): string {
  const safeTolerance = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0;
  const collides = (candidate: number) => Math.abs(candidate - answer) <= safeTolerance + 1e-9;

  const trimmed = (rawExample ?? "").trim();
  if (trimmed && !/[^0-9eE.+\-]/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && !collides(parsed)) {
      return trimmed;
    }
  }

  const isNegative = answer < 0;
  const sign = isNegative ? "-" : "";

  if (Number.isInteger(answer)) {
    for (const n of [15, 24, 37, 58, 73]) {
      const candidate = isNegative ? -n : n;
      if (!collides(candidate)) return String(candidate);
    }
    return String(Math.trunc(answer) + Math.ceil(safeTolerance) + 17);
  }

  const decimalPart = String(Math.abs(answer)).split(".")[1] ?? "";
  const useTwoDecimals = decimalPart.length >= 2;
  const decimalPool = useTwoDecimals ? ["1.25", "4.75", "6.40", "8.15"] : ["3.5", "6.2", "8.4", "1.7"];
  for (const text of decimalPool) {
    const candidateStr = `${sign}${text}`;
    if (!collides(Number(candidateStr))) return candidateStr;
  }
  return (answer + safeTolerance + 5.5).toFixed(useTwoDecimals ? 2 : 1);
}

/** Finds the first incomplete node on the trail, or the last node if all are done. */
export function findNextUnlockedNodeId(map: CoursePlanMap, progress: PlanProgress): string | null {
  const nodes = listAllTrailNodes(map);
  if (!nodes.length) return null;
  const firstIncomplete = nodes.find((node) => !progress.completedNodes[node.id]);
  return (firstIncomplete ?? nodes[nodes.length - 1]).id;
}
