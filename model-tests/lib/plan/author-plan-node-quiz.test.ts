import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { authorPlanNode } from "@/lib/plan/author-plan-node";
import { PlanStore } from "@/lib/plan/plan-store";
import { createEmptyProgress, type CoursePlanMap, type GeneratedNodeContent, type PlanActivityItem, type PlanTrailNode } from "@/lib/plan/plan-types";
import { disposeWarmProviderClis } from "@/lib/providers/warm-provider-cli";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

function hasCli(cmd: string): boolean {
  try {
    execFileSync(cmd, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const MODEL = process.env.PLAN_QUIZ_MODEL ?? "haiku";
const FINGERPRINT = "c".repeat(64);

const WORKSTATION: WorkstationRecord = {
  id: "ws-quiz-model-test",
  name: "Circuits.pdf",
  filePath: "/tmp/circuits.pdf",
  format: "pdf",
  fingerprint: FINGERPRINT,
  pageCount: 3,
  currentPage: 1,
  active: true,
  createdAt: "2026-12-15T00:00:00Z",
  lastOpenedAt: "2026-12-15T00:00:00Z",
};

// Money and a small table on purpose: the prompt must keep both inside the question, with no "$30".
const SLIDES = [
  { page: 1, title: "Ohm's law", text: "Voltage V = I × R. A 12 V battery across a 4 Ω resistor drives 3 A. Doubling R halves the current." },
  { page: 2, title: "Series and parallel", text: "Series: R = R1 + R2, same current through each. Parallel: 1/R = 1/R1 + 1/R2, same voltage across each. Two 6 Ω resistors in parallel give 3 Ω." },
  { page: 3, title: "Power and cost", text: "P = V × I. Energy = P × time. A 2 kW heater for 3 hours uses 6 kWh. At $0.20 per kWh that costs $1.20. Table: device | power | hours ; kettle | 2 kW | 0.5 ; lamp | 0.06 kW | 5" },
];

function drill(id: string, index: number): PlanTrailNode {
  return {
    id,
    index,
    sectionId: "sec-1",
    kind: "activity",
    title: `Practice ${index}: circuits`,
    goal: "Use Ohm's law, combine resistors and work out power and energy cost.",
    pages: [1, 2, 3],
    concepts: ["Ohm's law", "Series and parallel", "Power and energy cost"],
    hasDiagram: false,
    estimatedMinutes: 8,
  };
}

const FIRST = drill("node-drill-1", 1);
const SECOND = drill("node-drill-2", 2);
const MAP: CoursePlanMap = {
  version: 1,
  fingerprint: FINGERPRINT,
  workstationId: WORKSTATION.id,
  title: "Circuits",
  pageCount: 3,
  mappedThroughPage: 3,
  status: "ready",
  updatedAt: "2026-12-15T00:00:00Z",
  sections: [{ id: "sec-1", title: "Circuits", summary: "Ohm's law, resistors, power", nodes: [FIRST, SECOND] }],
  skippedPages: [],
};

function stemOf(item: PlanActivityItem): string {
  return "statement" in item ? item.statement : "prompt" in item ? item.prompt : "";
}

/** A text with an odd number of `$` signs has one that will not close maths: usually money written as "$30". */
function textsWithOddDollars(item: PlanActivityItem): string[] {
  const texts: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if ((value.match(/(?<!\\)\$/g) ?? []).length % 2 === 1) texts.push(value.slice(0, 120));
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.entries(value).forEach(([key, v]) => key !== "visual" && walk(v));
  };
  walk(item);
  return texts;
}

function describeSet(content: GeneratedNodeContent) {
  const types: Record<string, number> = {};
  for (const item of content.activities) types[item.type] = (types[item.type] ?? 0) + 1;
  return {
    count: content.activities.length,
    types,
    withVisual: content.activities.filter((item) => item.visual && item.visual.kind !== "none").length,
    withTable: content.activities.filter((item) => /\n\s*\|.*\|/.test(stemOf(item))).length,
    oddDollars: content.activities.flatMap(textsWithOddDollars),
  };
}

const normalise = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

describe.skipIf(!hasCli("claude"))(`Plan practice drills from ${MODEL}`, () => {
  const dirs: string[] = [];
  afterAll(async () => {
    await disposeWarmProviderClis();
    for (const dir of dirs) await fs.rm(dir, { recursive: true, force: true });
  });

  it("sizes a drill by its content, keeps data inside the question, and does not repeat an earlier drill", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-quiz-model-"));
    dirs.push(dir);
    const store = new PlanStore(dir);
    const extractPages = async (_w: WorkstationRecord, opts?: { startPage?: number }) => {
      const slide = SLIDES.find((s) => s.page === opts?.startPage) ?? SLIDES[0];
      return [{ ...slide, hasDiagram: false, mode: "digital-fast" as const, fromCache: true }];
    };
    const author = (node: PlanTrailNode) =>
      authorPlanNode({ workstation: WORKSTATION, map: MAP, node, progress: createEmptyProgress(FINGERPRINT), providerId: "claude-code", model: MODEL, store, extractPages: extractPages as never });

    const started = Date.now();
    const first = await author(FIRST);
    const second = await author(SECOND);
    const one = describeSet(first);
    const two = describeSet(second);
    const report = { model: MODEL, durationMs: Date.now() - started, first: one, second: two };
    console.info("[PlanQuizModelTest]", JSON.stringify(report));
    // PLAN_QUIZ_OUT=<file> keeps both drills for reading by eye.
    if (process.env.PLAN_QUIZ_OUT) await fs.writeFile(process.env.PLAN_QUIZ_OUT, JSON.stringify({ ...report, drills: [first, second] }, null, 2));

    for (const set of [one, two]) {
      expect(set.count).toBeGreaterThanOrEqual(3);
      expect(set.count).toBeLessThanOrEqual(15);
      // Visuals are for things to inspect, so most questions carry none.
      expect(set.withVisual).toBeLessThan(set.count / 2);
      expect(set.oddDollars).toEqual([]);
    }
    const earlier = new Set(first.activities.map((item) => normalise(stemOf(item))));
    const repeated = second.activities.map((item) => stemOf(item)).filter((stem) => earlier.has(normalise(stem)));
    expect(repeated).toEqual([]);
  }, 400_000);
});
