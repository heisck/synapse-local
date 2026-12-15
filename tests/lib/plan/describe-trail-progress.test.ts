import { describe, expect, it } from "vitest";
import { describeTrailProgress } from "@/lib/plan/describe-trail-progress";
import { createEmptyProgress, type CoursePlanMap, type PlanProgress, type PlanTrailNode } from "@/lib/plan/plan-types";

const FINGERPRINT = "a".repeat(64);

function node(id: string, index: number, sectionId: string): PlanTrailNode {
  return { id, index, sectionId, kind: "lesson", title: `Level ${id}`, goal: "", pages: [1], concepts: [], hasDiagram: false, estimatedMinutes: 5 };
}

const MAP: CoursePlanMap = {
  version: 1,
  fingerprint: FINGERPRINT,
  workstationId: "ws-1",
  title: "Course",
  pageCount: 10,
  mappedThroughPage: 10,
  status: "ready",
  updatedAt: "2026-12-15T00:00:00Z",
  skippedPages: [],
  sections: [
    { id: "s1", title: "Basics", summary: "", nodes: [node("a", 1, "s1"), node("b", 2, "s1")] },
    { id: "s2", title: "Methods", summary: "", nodes: [node("c", 3, "s2"), node("d", 4, "s2"), node("e", 5, "s2")] },
  ],
};

function progressWith(...done: string[]): PlanProgress {
  const progress = createEmptyProgress(FINGERPRINT);
  for (const id of done) {
    progress.completedNodes[id] = { completedAt: "2026-12-15T00:00:00Z", stars: 3, xpEarned: 40, missedConcepts: [] };
  }
  return progress;
}

describe("describeTrailProgress", () => {
  it("counts levels done overall and per section, and names the finished level's section", () => {
    const trail = describeTrailProgress(MAP, progressWith("a", "b", "c"), "c");

    expect(trail.levelsDone).toBe(3);
    expect(trail.levelsTotal).toBe(5);
    expect(trail.sections).toEqual([
      { id: "s1", title: "Basics", done: 2, total: 2 },
      { id: "s2", title: "Methods", done: 1, total: 3 },
    ]);
    expect(trail.section).toEqual({ id: "s2", title: "Methods", done: 1, total: 3, position: 2 });
    expect(trail.courseFinished).toBe(false);
  });

  it("points to the first unfinished level after the finished one, skipping levels already done", () => {
    const trail = describeTrailProgress(MAP, progressWith("a", "c"), "a");
    expect(trail.next?.id).toBe("b");

    const skipping = describeTrailProgress(MAP, progressWith("b", "c", "d"), "b");
    expect(skipping.next?.id).toBe("e");
  });

  it("goes back to an earlier unfinished level when every later one is done", () => {
    const trail = describeTrailProgress(MAP, progressWith("c", "d", "e"), "e");
    expect(trail.next?.id).toBe("a");
  });

  it("marks the course finished and offers no next level when every level is done", () => {
    const trail = describeTrailProgress(MAP, progressWith("a", "b", "c", "d", "e"), "e");
    expect(trail.courseFinished).toBe(true);
    expect(trail.next).toBeNull();
  });

  it("still counts progress for a level that is no longer on the map, with no section", () => {
    const trail = describeTrailProgress(MAP, progressWith("a", "gone"), "gone");
    expect(trail.levelsDone).toBe(1);
    expect(trail.section).toBeNull();
    expect(trail.next?.id).toBe("b");
  });

  it("ignores a completed-node key inherited from Object.prototype", () => {
    const constructorMap: CoursePlanMap = { ...MAP, sections: [{ id: "s1", title: "Basics", summary: "", nodes: [node("constructor", 1, "s1"), node("toString", 2, "s1")] }] };
    const trail = describeTrailProgress(constructorMap, progressWith(), "toString");
    expect(trail.levelsDone).toBe(0);
    expect(trail.next?.id).toBe("constructor");
  });

  it("reports an empty map as unfinished with nothing next", () => {
    const trail = describeTrailProgress({ ...MAP, sections: [] }, progressWith(), "a");
    expect(trail).toMatchObject({ levelsDone: 0, levelsTotal: 0, sections: [], section: null, courseFinished: false, next: null });
  });
});
