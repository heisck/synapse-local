import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DocHelperClient } from "../documents/doc-helper-client";
import { getSharedDocHelperClient } from "../documents/doc-helper-client";
import type { DocumentKind } from "../documents/document-types";
import { validateLocalDocumentPath } from "../documents/validate-local-path";

export interface WorkstationRecord {
  id: string;
  name: string;
  filePath: string;
  format: DocumentKind;
  fingerprint: string;
  pageCount: number;
  currentPage: number;
  active: boolean;
  createdAt: string;
  lastOpenedAt: string;
  /** Shown first in the workstation list. */
  pinned?: boolean;
  /** Free-text group name, e.g. a course. */
  group?: string;
  /** The provider and model this workstation talks to. */
  providerId?: string;
  model?: string;
}

/** What the user may change on a workstation besides its page. */
export type WorkstationSettings = Partial<Pick<WorkstationRecord, "pinned" | "group" | "providerId" | "model" | "name">>;

// Letters, digits, spaces and everyday punctuation; no markup or control characters.
const SETTING_TEXT = /^[\p{L}\p{N} ._:/@()+,'&!?#-]{0,80}$/u;
/** A workstation name: any printable text up to 120 characters (file names carry all sorts), never empty or markup. */
const NAME_TEXT = /^[^\p{C}<>]{1,120}$/u;

/** Returns the checked settings, or an error message for the first bad field. Unknown fields are refused. */
export function parseWorkstationSettings(body: Record<string, unknown>): WorkstationSettings | string {
  const settings: WorkstationSettings = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "page") continue;
    if (key === "pinned") {
      if (typeof value !== "boolean") return "pinned must be true or false.";
      settings.pinned = value;
    } else if (key === "name") {
      if (typeof value !== "string" || !NAME_TEXT.test(value.trim())) return "name must be 1 to 120 characters of plain text.";
      settings.name = value.trim();
    } else if (key === "group" || key === "providerId" || key === "model") {
      if (typeof value !== "string" || !SETTING_TEXT.test(value)) return `${key} must be short plain text.`;
      settings[key] = value.trim();
    } else {
      return `Unknown workstation setting "${key}".`;
    }
  }
  return settings;
}

interface WorkstationsFile {
  version: 1;
  workstations: WorkstationRecord[];
}

function defaultStorePath(): string {
  return (
    process.env.SYNAPSE_WORKSTATIONS_PATH?.trim() ||
    path.join(os.homedir(), ".config", "synapse-local", "workstations.json")
  );
}

/**
 * Local workstation registry: stores only references (`name` + absolute `filePath`)
 * without copying or uploading original files, and never triggers OCR on add/list.
 */
export class WorkstationStore {
  readonly storePath: string;
  private readonly docHelper: Pick<DocHelperClient, "inspectDoc">;
  private writeLock: Promise<void> = Promise.resolve();

  constructor(
    storePath: string = defaultStorePath(),
    docHelper: Pick<DocHelperClient, "inspectDoc"> = getSharedDocHelperClient(),
  ) {
    this.storePath = storePath;
    this.docHelper = docHelper;
  }

  private async readAll(): Promise<WorkstationRecord[]> {
    try {
      const raw = await fs.readFile(this.storePath, "utf-8");
      const parsed = JSON.parse(raw) as Partial<WorkstationsFile>;
      return Array.isArray(parsed.workstations) ? parsed.workstations : [];
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        console.warn("[WorkstationStore] failed to read workstations file; starting empty", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return [];
    }
  }

  private async writeAll(workstations: WorkstationRecord[]): Promise<void> {
    await fs.mkdir(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    const payload: WorkstationsFile = { version: 1, workstations };
    await fs.writeFile(tmp, JSON.stringify(payload, null, 2), "utf-8");
    await fs.rename(tmp, this.storePath);
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeLock.then(fn, fn);
    this.writeLock = next.then(() => undefined, () => undefined);
    return next;
  }

  async list(): Promise<WorkstationRecord[]> {
    return this.readAll();
  }

  async getActive(): Promise<WorkstationRecord | null> {
    const all = await this.readAll();
    return all.find((w) => w.active) ?? null;
  }

  async getById(id: string): Promise<WorkstationRecord | null> {
    const all = await this.readAll();
    return all.find((w) => w.id === id) ?? null;
  }

  async add(input: { filePath: unknown; name?: string; activate?: boolean }): Promise<WorkstationRecord> {
    const validated = await validateLocalDocumentPath(input.filePath);
    const meta = await this.docHelper.inspectDoc(validated.filePath);

    return this.withLock(async () => {
      const all = await this.readAll();
      const now = new Date().toISOString();
      const shouldActivate = input.activate ?? true;
      const cleanName = input.name?.trim() || path.parse(validated.fileName).name;

      const existingIdx = all.findIndex(
        (w) => w.filePath === validated.filePath && w.fingerprint === validated.fingerprint,
      );
      if (existingIdx >= 0) {
        const updated = all.map((w, idx) =>
          idx === existingIdx
            ? {
                ...w,
                name: input.name?.trim() ? cleanName : w.name,
                pageCount: meta.pageCount,
                active: shouldActivate ? true : w.active,
                lastOpenedAt: shouldActivate ? now : w.lastOpenedAt,
              }
            : shouldActivate
              ? { ...w, active: false }
              : w,
        );
        await this.writeAll(updated);
        return updated[existingIdx];
      }

      const created: WorkstationRecord = {
        id: `ws-${randomUUID().slice(0, 8)}`,
        name: cleanName,
        filePath: validated.filePath,
        format: meta.format,
        fingerprint: validated.fingerprint,
        pageCount: meta.pageCount,
        currentPage: 1,
        active: shouldActivate,
        createdAt: now,
        lastOpenedAt: now,
      };

      const next = shouldActivate
        ? [...all.map((w) => ({ ...w, active: false })), created]
        : [...all, created];
      await this.writeAll(next);
      return created;
    });
  }

  async activate(id: string, page?: number): Promise<WorkstationRecord | null> {
    return this.withLock(async () => {
      const all = await this.readAll();
      const target = all.find((w) => w.id === id);
      if (!target) return null;
      const now = new Date().toISOString();
      const nextPage =
        typeof page === "number" && Number.isInteger(page)
          ? Math.max(1, Math.min(target.pageCount, page))
          : target.currentPage;

      const updated = all.map((w) =>
        w.id === id
          ? { ...w, active: true, currentPage: nextPage, lastOpenedAt: now }
          : { ...w, active: false },
      );
      await this.writeAll(updated);
      return updated.find((w) => w.id === id) ?? null;
    });
  }

  async setPage(id: string, page: number): Promise<WorkstationRecord | null> {
    return this.withLock(async () => {
      const all = await this.readAll();
      const target = all.find((w) => w.id === id);
      if (!target) return null;
      const clamped = Math.max(1, Math.min(target.pageCount, Math.trunc(page)));
      const updated = all.map((w) => (w.id === id ? { ...w, currentPage: clamped } : w));
      await this.writeAll(updated);
      return updated.find((w) => w.id === id) ?? null;
    });
  }

  async update(id: string, settings: WorkstationSettings): Promise<WorkstationRecord | null> {
    return this.withLock(async () => {
      const all = await this.readAll();
      if (!all.some((w) => w.id === id)) return null;
      const updated = all.map((w) => (w.id === id ? { ...w, ...settings } : w));
      await this.writeAll(updated);
      return updated.find((w) => w.id === id) ?? null;
    });
  }

  async remove(id: string): Promise<boolean> {
    return this.withLock(async () => {
      const all = await this.readAll();
      const remaining = all.filter((w) => w.id !== id);
      if (remaining.length === all.length) return false;
      // Never auto-activate another workstation when removing? Keep explicit activation, or leave none active.
      await this.writeAll(remaining);
      return true;
    });
  }
}

const GLOBAL_WS_STORE_KEY = "__synapseLocalWorkstationStore__";

export function getSharedWorkstationStore(): WorkstationStore {
  const g = globalThis as Record<string, unknown>;
  let store = g[GLOBAL_WS_STORE_KEY] as WorkstationStore | undefined;
  if (!store) {
    store = new WorkstationStore();
    g[GLOBAL_WS_STORE_KEY] = store;
  }
  return store;
}
