import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADAPTIVE_TUTOR_PEDAGOGY,
  authorPlanNode,
  findMcqLengthBiasIssues,
  sanitizeActivityItem,
  sanitizeGeneratedNode,
  shuffleChoiceOptions,
  summarizeTaughtNodes,
  targetExamQuestionCount,
} from "@/lib/plan/author-plan-node";
import { PlanStore } from "@/lib/plan/plan-store";
import {
  createEmptyProgress,
  safeNumericFormatExample,
  type CoursePlanMap,
  type PlanTrailNode,
} from "@/lib/plan/plan-types";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const FINGERPRINT = "c".repeat(64);

const SAMPLE_NODE: PlanTrailNode = {
  id: "node-1",
  index: 1,
  sectionId: "sec-1",
  kind: "lesson",
  title: "Stacks & LIFO",
  goal: "Understand push and pop",
  pages: [1, 2],
  concepts: ["Stack", "Push", "Pop"],
  hasDiagram: true,
  estimatedMinutes: 4,
};

describe("authorPlanNode & sanitizers", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length) {
      await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("validates activity types, strips leaked numeric format examples, and rejects malformed items", () => {
    const numItem = sanitizeActivityItem(
      { type: "numeric-fill", prompt: "2 + 3 = ?", answer: 5, formatExample: "5", formatHint: "Numbers only" },
      "q1",
      "Math",
    );
    expect(numItem).toMatchObject({ type: "numeric-fill", answer: 5 });
    expect(numItem?.type === "numeric-fill" ? numItem.formatExample : "").not.toBe("5");

    // Safe distinct formatExample is preserved; colliding examples (exact, decimal, or within tolerance) are replaced.
    expect(safeNumericFormatExample(92, "92", 0)).not.toBe("92");
    expect(safeNumericFormatExample(92, "15", 0)).toBe("15");
    expect(safeNumericFormatExample(15, "15", 0)).toBe("24");
    expect(safeNumericFormatExample(3.14, "3.14", 0.01)).not.toBe("3.14");
    expect(safeNumericFormatExample(15, "18", 5)).not.toBe("18");
    expect(safeNumericFormatExample(-4.2, "-4.2", 0)).toMatch(/^-/);

    // Non-numeric answer MUST be rejected so fill-in is strictly numbers-only.
    expect(
      sanitizeActivityItem(
        { type: "numeric-fill", prompt: "Name the phase", answer: "lexical analysis" },
        "q2",
        "Lexer",
      ),
    ).toBeNull();

    // Single-word cloze passes; multi-word sentence blank is rejected.
    expect(
      sanitizeActivityItem(
        { type: "word-cloze", prompt: "Complete term", fullWord: "compiler", maskedDisplay: "com___er", missingPart: "pil", hint: "3 letters" },
        "q3",
        "Compiler",
      ),
    ).toMatchObject({ type: "word-cloze", missingPart: "pil" });

    expect(
      sanitizeActivityItem(
        { type: "word-cloze", prompt: "Complete sentence", fullWord: "a whole sentence", maskedDisplay: "___", missingPart: "two words", hint: "" },
        "q4",
        "Bad",
      ),
    ).toBeNull();

    // Matching rejects duplicate left/right texts.
    expect(
      sanitizeActivityItem(
        { type: "matching", prompt: "Match", pairs: [{ left: "A", right: "1" }, { left: "A", right: "2" }] },
        "q5",
        "Pairs",
      ),
    ).toBeNull();

    expect(
      sanitizeActivityItem(
        { type: "classify", prompt: "Sort", categories: ["Static", "Dynamic"], items: [{ label: "Type check", categoryIndex: 0 }, { label: "Null deref", categoryIndex: 1 }] },
        "q6",
        "Checks",
      ),
    ).toMatchObject({ type: "classify" });

    // Spot-error validates steps, errorIndex, and optional reasons; preserves attached visual.
    const spotErr = sanitizeActivityItem(
      {
        type: "spot-error",
        prompt: "Find the flawed step:",
        steps: ["Open file", "Parse JSON", "Divide by zero", "Return result"],
        errorIndex: 2,
        reasons: ["Division by zero crashes at runtime", "File is already closed"],
        correctReasonIndex: 0,
        visual: {
          kind: "ui",
          spec: {
            root: "card",
            elements: {
              card: { type: "Callout", props: { title: "Trace", text: "x = 0" }, children: [] },
            },
          },
        },
      },
      "q7",
      "Errors",
    );
    expect(spotErr).toMatchObject({ type: "spot-error", errorIndex: 2 });
    expect(spotErr?.visual?.kind).toBe("ui");

    // Table-fill validates fixed + interactive blank cells and rejects tables with zero blanks.
    const tableFill = sanitizeActivityItem(
      {
        type: "table-fill",
        prompt: "Complete the truth table:",
        headers: ["A", "B", "A AND B"],
        rows: [
          ["1", "0", { options: ["0", "1"], correctIndex: 0 }],
          ["1", "1", { options: ["0", "1"], correctIndex: 1 }],
        ],
      },
      "q8",
      "Logic",
    );
    expect(tableFill).toMatchObject({ type: "table-fill", headers: ["A", "B", "A AND B"] });
    expect(
      sanitizeActivityItem(
        { type: "table-fill", prompt: "No blanks", headers: ["A", "B"], rows: [["1", "2"]] },
        "q9",
        "Logic",
      ),
    ).toBeNull();
  });

  it("shuffles MCQ options deterministically, skips positional references, and detects MCQ length bias", () => {
    const opts = ["Alpha option", "Beta option", "Gamma option", "Delta option"];
    const shuffled = shuffleChoiceOptions(opts, 0, "seed-xyz");
    expect(shuffled.options).toHaveLength(4);
    expect(shuffled.options[shuffled.correctIndex]).toBe("Alpha option");

    const positional = ["Alpha", "Beta", "Both A and B", "None of the above"];
    expect(shuffleChoiceOptions(positional, 2, "seed-pos")).toEqual({ options: positional, correctIndex: 2 });

    const biased = findMcqLengthBiasIssues([
      {
        id: "mcq-biased",
        type: "mcq",
        concept: "HCI",
        prompt: "What does HAI add?",
        options: [
          "Only touching devices",
          "How people collaborate with, delegate tasks to, and build calibrated trust in adaptive AI systems over time",
          "Replacing all humans",
          "Only model training",
        ],
        correctIndex: 1,
        explanation: "Balanced test.",
      },
      {
        id: "mcq-balanced",
        type: "mcq",
        concept: "HCI",
        prompt: "Balanced?",
        options: ["First balanced choice", "Second balanced choice", "Third balanced choice", "Fourth balanced choice"],
        correctIndex: 2,
        explanation: "Balanced.",
      },
    ]);
    expect(biased.map((b) => b.id)).toEqual(["mcq-biased"]);
  });

  it("drops malformed widget scripts gracefully instead of crashing a lesson", () => {
    const clean = sanitizeGeneratedNode(SAMPLE_NODE, {
      title: "Stacks",
      mentalModelHook: "Like a pile of dinner plates.",
      beats: [
        {
          id: "b1",
          title: "Broken script fallback",
          explanation: "Push adds to the top.",
          visual: { kind: "widget", html: "<script>function broken( {</script><div>x</div>", sceneCount: 2 },
        },
        {
          id: "b2",
          title: "Valid walkthrough",
          explanation: "Trace push(5) then pop().",
          visual: {
            kind: "walkthrough",
            title: "Stack Trace",
            steps: [{ label: "Push 5", highlight: "stack.push(5)", state: { top: 5 }, note: "5 goes on top." }],
          },
        },
      ],
      activities: [],
      memoryAnchors: [{ term: "LIFO", anchor: "Last In, First Out — like the last plate placed on top." }],
    });

    expect(clean.beats).toHaveLength(2);
    expect(clean.beats[0].visual.kind).toBe("none");
    expect(clean.beats[1].visual.kind).toBe("walkthrough");
    expect(clean.memoryAnchors[0].term).toBe("LIFO");
  });

  it("scales exam question count strictly within 15 to 30", () => {
    expect(targetExamQuestionCount({ ...SAMPLE_NODE, concepts: ["A"], pages: [1] })).toBe(15);
    expect(targetExamQuestionCount({ ...SAMPLE_NODE, concepts: Array.from({ length: 30 }, (_, i) => `C${i}`), pages: Array.from({ length: 40 }, (_, i) => i + 1) })).toBe(30);
  });

  it("enforces balanced MCQ option lengths, Closed-Book Stranger Test, no word-cloze, and no slider-matching toys in pedagogy", () => {
    expect(ADAPTIVE_TUTOR_PEDAGOGY).toMatch(/BALANCED OPTION LENGTH/i);
    expect(ADAPTIVE_TUTOR_PEDAGOGY).toMatch(/CLOSED-BOOK STRANGER TEST/i);
    expect(ADAPTIVE_TUTOR_PEDAGOGY).toMatch(/slider-matching toy/i);
    expect(ADAPTIVE_TUTOR_PEDAGOGY).toMatch(/formatExample MUST NEVER equal/i);
    expect(ADAPTIVE_TUTOR_PEDAGOGY).not.toContain('"word-cloze"');
  });

  it("authors once, injects weak concepts for cumulative revision, and serves cached content on repeat calls", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-author-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);
    const workstation: WorkstationRecord = {
      id: "ws-1",
      name: "DS.pdf",
      filePath: "/tmp/DS.pdf",
      format: "pdf",
      fingerprint: FINGERPRINT,
      pageCount: 4,
      currentPage: 1,
      active: true,
      createdAt: "2026-12-12T00:00:00.000Z",
      lastOpenedAt: "2026-12-12T00:00:00.000Z",
    };
    const map: CoursePlanMap = {
      version: 1,
      fingerprint: FINGERPRINT,
      workstationId: workstation.id,
      title: "Data Structures",
      pageCount: 4,
      mappedThroughPage: 4,
      status: "ready",
      updatedAt: "2026-12-12T00:00:00.000Z",
      sections: [{ id: "sec-1", title: "Linear", summary: "Stacks", nodes: [SAMPLE_NODE] }],
      skippedPages: [],
    };
    const progress = createEmptyProgress(FINGERPRINT);
    progress.conceptStats["Pointer Aliasing"] = { correct: 0, wrong: 3, lastSeenAt: "2026-12-12T00:00:00.000Z" };

    const callModelJson = vi.fn(async () => ({
      title: "Stacks & LIFO",
      mentalModelHook: "Think of stacked trays.",
      beats: [{ id: "b1", title: "Push", explanation: "Adds an item on top.", visual: { kind: "none" } }],
      activities: [{ id: "a1", type: "true-false", concept: "Stack", statement: "Stacks are FIFO.", answer: false, explanation: "Stacks are LIFO." }],
      memoryAnchors: [],
      summaryTakeaways: ["Stacks remove the most recently added item first."],
    }));

    const first = await authorPlanNode({
      workstation,
      map,
      node: SAMPLE_NODE,
      progress,
      providerId: "claude-code",
      model: "sonnet",
      store,
      callModelJson: callModelJson as never,
      extractPages: vi.fn(async (_w, opts) => [
        { page: opts?.startPage ?? 1, title: "Stacks", text: "LIFO structure", hasDiagram: false, mode: "digital-fast" as const, fromCache: true },
      ]),
    });

    expect(first.beats).toHaveLength(1);
    expect(callModelJson).toHaveBeenCalledTimes(1);

    // Second call must hit disk cache with zero AI calls!
    const second = await authorPlanNode({
      workstation,
      map,
      node: SAMPLE_NODE,
      progress,
      providerId: "claude-code",
      model: "sonnet",
      store,
      callModelJson: callModelJson as never,
    });
    expect(second.title).toBe("Stacks & LIFO");
    expect(callModelJson).toHaveBeenCalledTimes(1);
  });

  it("grounds practice drills in cached prior lesson screens, runs a quality repair pass when below floor, and preserves recap screens on ensureActivities", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-grounding-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);

    const lessonNode: PlanTrailNode = { ...SAMPLE_NODE, id: "lesson-1", index: 1, kind: "lesson" };
    const drillNode: PlanTrailNode = {
      ...SAMPLE_NODE,
      id: "drill-1",
      index: 2,
      kind: "activity",
      title: "Stacks Drill",
    };
    const recapNode: PlanTrailNode = {
      ...SAMPLE_NODE,
      id: "recap-1",
      index: 3,
      kind: "recap",
      title: "Final Course Recap",
      milestone: true,
    };

    // Save prior taught lesson with live screens + cached recap with live screens and empty activities.
    await store.saveNodeContent(FINGERPRINT, {
      nodeId: lessonNode.id,
      kind: "lesson",
      title: "Stacks & LIFO",
      mentalModelHook: "Stack of plates.",
      memoryAnchors: [],
      screens: [
        {
          id: "s1",
          title: "Push and Pop",
          canvas: EMPTY_CANVAS,
          explanation: "Push places an item on top; pop removes the top item in O(1) time.",
          widgetScenes: {},
        },
      ],
      beats: [],
      activities: [],
      summaryTakeaways: ["LIFO order means last in, first out."],
      generatedAt: "2026-12-12T00:00:00.000Z",
    });
    await store.saveNodeContent(FINGERPRINT, {
      nodeId: recapNode.id,
      kind: "recap",
      title: "Final Course Recap",
      mentalModelHook: "All linear structures connected.",
      memoryAnchors: [],
      screens: [
        {
          id: "recap-s1",
          title: "Mental Map",
          canvas: EMPTY_CANVAS,
          explanation: "Stacks and queues differ only in which end items leave.",
          widgetScenes: {},
        },
      ],
      beats: [],
      activities: [],
      summaryTakeaways: [],
      generatedAt: "2026-12-12T00:00:00.000Z",
    });

    const digest = summarizeTaughtNodes([
      (await store.getNodeContent(FINGERPRINT, lessonNode.id))!,
    ]);
    expect(digest).toContain("Push and Pop");
    expect(digest).toContain("O(1) time");

    const workstation: WorkstationRecord = {
      id: "ws-1",
      name: "DS.pdf",
      filePath: "/tmp/DS.pdf",
      format: "pdf",
      fingerprint: FINGERPRINT,
      pageCount: 4,
      currentPage: 1,
      active: true,
      createdAt: "2026-12-12T00:00:00.000Z",
      lastOpenedAt: "2026-12-12T00:00:00.000Z",
    };
    const map: CoursePlanMap = {
      version: 1,
      fingerprint: FINGERPRINT,
      workstationId: workstation.id,
      title: "Data Structures",
      pageCount: 4,
      mappedThroughPage: 4,
      status: "ready",
      updatedAt: "2026-12-12T00:00:00.000Z",
      sections: [{ id: "sec-1", title: "Linear", summary: "Stacks", nodes: [lessonNode, drillNode, recapNode] }],
      skippedPages: [],
    };
    const progress = createEmptyProgress(FINGERPRINT);
    const makeTf = (n: number) => ({
      id: `tf-${n}`,
      type: "true-false",
      concept: "Stack",
      statement: `Statement ${n}`,
      answer: n % 2 === 0,
      explanation: `Reason ${n}`,
    });

    // First call returns only 2 items (< 5 floor) -> repair pass runs and returns 6 items.
    let drillCalls = 0;
    const callModelDrill = vi.fn(async (req: { prompt: string }) => {
      drillCalls++;
      expect(req.prompt).toContain("<what_was_taught>");
      expect(req.prompt).toContain("Push places an item on top");
      if (drillCalls === 1) {
        return { title: "Stacks Drill", beats: [], activities: [makeTf(1), makeTf(2)] };
      }
      expect(req.prompt).toContain("QUALITY REPAIR REQUIRED");
      return {
        title: "Stacks Drill",
        beats: [],
        activities: [makeTf(1), makeTf(2), makeTf(3), makeTf(4), makeTf(5), makeTf(6)],
      };
    });

    const drill = await authorPlanNode({
      workstation,
      map,
      node: drillNode,
      progress,
      providerId: "claude-code",
      model: "sonnet",
      store,
      callModelJson: callModelDrill as never,
      extractPages: vi.fn(async (_w, opts) => [
        { page: opts?.startPage ?? 1, title: "Stacks", text: "LIFO", hasDiagram: false, mode: "digital-fast" as const, fromCache: true },
      ]),
    });
    expect(drillCalls).toBe(2);
    expect(drill.activities).toHaveLength(6);

    // ensureActivities on recap authors mastery exam questions while preserving saved screens.
    const recapWithExam = await authorPlanNode({
      workstation,
      map,
      node: recapNode,
      progress,
      providerId: "claude-code",
      model: "sonnet",
      ensureActivities: true,
      store,
      callModelJson: vi.fn(async () => ({
        title: "Final Course Recap",
        beats: [],
        activities: Array.from({ length: 8 }, (_, i) => makeTf(i + 1)),
      })) as never,
      extractPages: vi.fn(async (_w, opts) => [
        { page: opts?.startPage ?? 1, title: "Stacks", text: "LIFO", hasDiagram: false, mode: "digital-fast" as const, fromCache: true },
      ]),
    });
    expect(recapWithExam.screens).toHaveLength(1);
    expect(recapWithExam.activities).toHaveLength(8);
  });
});
