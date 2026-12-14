import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createEmptyProgress,
  type CelebrationTier,
  type CompletedNodeRecord,
  type CoursePlanMap,
  type GeneratedNodeContent,
  type PlanProgress,
} from "./plan-types";
import { createOneAtATimeQueue } from "../files/run-one-at-a-time";
import { writeFileAtomic } from "../files/write-file-atomic";

const SAFE_FINGERPRINT = /^[a-f0-9]{64}$/;
const SAFE_NODE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function defaultPlansDir(): string {
  return (
    process.env.SYNAPSE_PLANS_DIR?.trim() ||
    path.join(os.homedir(), ".local", "share", "synapse-local", "plans")
  );
}

function assertSafeFingerprint(fingerprint: string): void {
  if (!SAFE_FINGERPRINT.test(fingerprint)) {
    throw new Error("[PlanStore] Invalid document fingerprint.");
  }
}

function assertSafeNodeId(nodeId: string): void {
  if (!SAFE_NODE_ID.test(nodeId)) {
    throw new Error("[PlanStore] Invalid node id.");
  }
}

function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  return writeFileAtomic(filePath, JSON.stringify(data, null, 2));
}

async function readJsonOrNull<T>(filePath: string, label: string): Promise<T | null> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    // Keep the broken file beside the new one, so the next save never overwrites what could be recovered.
    const keptAs = `${filePath}.corrupt-${Date.now()}`;
    await fs.rename(filePath, keptAs);
    console.warn(`[PlanStore] set aside corrupt ${label}`, {
      filePath,
      keptAs,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

interface NodeCompletionInput {
  nodeId: string;
  tier: CelebrationTier;
  stars: 1 | 2 | 3;
  scorePercent?: number;
  xpEarned: number;
  conceptResults?: Array<{ concept: string; correct: boolean }>;
  missedConcepts?: string[];
}

/**
 * Persists generated Plan Mode course maps, cached lesson/activity content, and learner progress
 * under `~/.local/share/synapse-local/plans/<fingerprint>/`.
 * Reopening a built course or completed lesson requires zero AI calls.
 */
export class PlanStore {
  readonly plansDir: string;
  /** The last progress write queued for each plan; each read-change-write of progress.json waits for the one before it. */
  private readonly runProgressWrite = createOneAtATimeQueue();

  constructor(plansDir: string = defaultPlansDir()) {
    this.plansDir = plansDir;
  }

  private planFolder(fingerprint: string): string {
    assertSafeFingerprint(fingerprint);
    return path.join(this.plansDir, fingerprint);
  }

  private mapPath(fingerprint: string): string {
    return path.join(this.planFolder(fingerprint), "map.json");
  }

  private progressPath(fingerprint: string): string {
    return path.join(this.planFolder(fingerprint), "progress.json");
  }

  private nodePath(fingerprint: string, nodeId: string): string {
    assertSafeNodeId(nodeId);
    return path.join(this.planFolder(fingerprint), "nodes", `${nodeId}.json`);
  }

  async getMap(fingerprint: string): Promise<CoursePlanMap | null> {
    return readJsonOrNull<CoursePlanMap>(this.mapPath(fingerprint), "map.json");
  }

  async saveMap(map: CoursePlanMap): Promise<void> {
    await atomicWriteJson(this.mapPath(map.fingerprint), {
      ...map,
      updatedAt: new Date().toISOString(),
    });
  }

  async getNodeContent(fingerprint: string, nodeId: string): Promise<GeneratedNodeContent | null> {
    return readJsonOrNull<GeneratedNodeContent>(this.nodePath(fingerprint, nodeId), `node ${nodeId}`);
  }

  async saveNodeContent(fingerprint: string, content: GeneratedNodeContent): Promise<void> {
    await atomicWriteJson(this.nodePath(fingerprint, content.nodeId), content);
  }

  async listCachedNodeIds(fingerprint: string): Promise<string[]> {
    const dir = path.join(this.planFolder(fingerprint), "nodes");
    try {
      const entries = await fs.readdir(dir);
      return entries
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -5))
        .filter((id) => SAFE_NODE_ID.test(id));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  async getProgress(fingerprint: string): Promise<PlanProgress> {
    const existing = await readJsonOrNull<PlanProgress>(this.progressPath(fingerprint), "progress.json");
    if (existing && existing.version === 1 && existing.fingerprint === fingerprint) {
      return existing;
    }
    return createEmptyProgress(fingerprint);
  }

  async recordNodeCompletion(
    fingerprint: string,
    input: NodeCompletionInput,
  ): Promise<{ progress: PlanProgress; celebrationSlot: number }> {
    assertSafeNodeId(input.nodeId);
    // Two completions at once (a double click, two tabs) must not both read the old file and both add XP.
    return this.runProgressWrite(fingerprint, () => this.writeNodeCompletion(fingerprint, input));
  }

  private async writeNodeCompletion(
    fingerprint: string,
    input: NodeCompletionInput,
  ): Promise<{ progress: PlanProgress; celebrationSlot: number }> {
    const progress = await this.getProgress(fingerprint);
    const now = new Date().toISOString();
    // Own keys only: a node id or concept such as "constructor" must not read Object.prototype (phase 10 review).
    const prev = Object.hasOwn(progress.completedNodes, input.nodeId) ? progress.completedNodes[input.nodeId] : undefined;
    const isFirstCompletion = !prev;

    const record: CompletedNodeRecord = {
      completedAt: now,
      stars: prev ? (Math.max(prev.stars, input.stars) as 1 | 2 | 3) : input.stars,
      scorePercent:
        input.scorePercent !== undefined
          ? prev?.scorePercent !== undefined
            ? Math.max(prev.scorePercent, input.scorePercent)
            : input.scorePercent
          : prev?.scorePercent,
      xpEarned: isFirstCompletion ? input.xpEarned : prev.xpEarned,
      missedConcepts: input.missedConcepts ?? [],
    };
    progress.completedNodes[input.nodeId] = record;

    if (isFirstCompletion) {
      progress.xp += Math.max(0, Math.round(input.xpEarned));
      progress.streak += 1;
    }

    for (const item of input.conceptResults ?? []) {
      const key = item.concept.trim().slice(0, 120);
      // Assigning "__proto__" would replace the object's prototype instead of saving a concept.
      if (!key || key === "__proto__") continue;
      const cur = Object.hasOwn(progress.conceptStats, key) ? progress.conceptStats[key] : { correct: 0, wrong: 0, lastSeenAt: now };
      if (item.correct) cur.correct += 1;
      else cur.wrong += 1;
      cur.lastSeenAt = now;
      progress.conceptStats[key] = cur;
    }

    const celebrationSlot = progress.celebrationCursor[input.tier] ?? 0;
    progress.celebrationCursor[input.tier] = celebrationSlot + 1;
    progress.updatedAt = now;

    await atomicWriteJson(this.progressPath(fingerprint), progress);
    return { progress, celebrationSlot };
  }

  async deletePlan(fingerprint: string): Promise<void> {
    await fs.rm(this.planFolder(fingerprint), { recursive: true, force: true });
  }
}

const GLOBAL_PLAN_STORE_KEY = "__synapseLocalPlanStore__";

export function getSharedPlanStore(): PlanStore {
  const g = globalThis as Record<string, unknown>;
  let store = g[GLOBAL_PLAN_STORE_KEY] as PlanStore | undefined;
  if (!store) {
    store = new PlanStore();
    g[GLOBAL_PLAN_STORE_KEY] = store;
  }
  return store;
}
