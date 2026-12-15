import { listAllTrailNodes, type CoursePlanMap, type PlanProgress, type PlanTrailNode } from "./plan-types";

export interface SectionProgress {
  id: string;
  title: string;
  done: number;
  total: number;
}

export interface TrailProgress {
  levelsDone: number;
  levelsTotal: number;
  /** Every section in trail order, with how many of its levels are done. */
  sections: SectionProgress[];
  /** The section holding the finished level and its 1-based place, or null if the level is not on the map. */
  section: (SectionProgress & { position: number }) | null;
  courseFinished: boolean;
  /** The first unfinished level after the finished one (or before it, if all later ones are done). */
  next: PlanTrailNode | null;
}

/**
 * Says where a learner stands on the course after finishing a level: levels done overall, each
 * section's share, the finished level's section, and the next level worth opening.
 */
export function describeTrailProgress(map: CoursePlanMap, progress: PlanProgress, finishedNodeId: string): TrailProgress {
  const isDone = (node: PlanTrailNode) => Object.hasOwn(progress.completedNodes, node.id);
  const sections = map.sections.map((section) => ({
    id: section.id,
    title: section.title,
    done: section.nodes.filter(isDone).length,
    total: section.nodes.length,
  }));
  const position = map.sections.findIndex((section) => section.nodes.some((node) => node.id === finishedNodeId));
  const nodes = listAllTrailNodes(map);
  const finishedIndex = nodes.findIndex((node) => node.id === finishedNodeId);
  const later = nodes.slice(finishedIndex + 1).find((node) => !isDone(node));
  const earlier = nodes.slice(0, Math.max(0, finishedIndex)).find((node) => !isDone(node));
  const levelsDone = nodes.filter(isDone).length;
  return {
    levelsDone,
    levelsTotal: nodes.length,
    sections,
    section: position >= 0 ? { ...sections[position], position: position + 1 } : null,
    courseFinished: nodes.length > 0 && levelsDone === nodes.length,
    next: later ?? earlier ?? null,
  };
}
