import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeFileAtomic } from "../files/write-file-atomic";
import { EMPTY_CANVAS, readSavedCanvas, type CanvasState } from "./canvas-state";

function defaultCanvasDirectory(): string {
  return path.join(process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), ".config"), "synapse-local", "canvas");
}

/** One JSON file per workspace session, so the canvas survives a server restart. Writes are atomic and in order. */
export class CanvasFileStore {
  private writes = new Map<string, Promise<void>>();

  constructor(private readonly directory: string = defaultCanvasDirectory()) {}

  private fileFor(sessionKey: string): string {
    return path.join(this.directory, `${createHash("sha256").update(sessionKey).digest("hex").slice(0, 32)}.json`);
  }

  async load(sessionKey: string): Promise<CanvasState> {
    await this.writes.get(sessionKey);
    try {
      return readSavedCanvas(JSON.parse(await fs.readFile(this.fileFor(sessionKey), "utf-8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[CanvasStore] unreadable canvas, starting empty", { sessionKey, error });
      return EMPTY_CANVAS;
    }
  }

  save(sessionKey: string, canvas: CanvasState | null): Promise<void> {
    const file = this.fileFor(sessionKey);
    const write = async () => {
      if (!canvas) {
        await fs.rm(file, { force: true });
        return;
      }
      await writeFileAtomic(file, JSON.stringify(canvas), { mode: 0o600, dirMode: 0o700 });
    };
    const next = (this.writes.get(sessionKey) ?? Promise.resolve())
      .then(write)
      .catch((error) => {
        console.error("[CanvasStore] could not save canvas", { sessionKey, error });
      })
      .finally(() => {
        // Forget a session's queue once its last save is done, so ended sessions do not pile up.
        if (this.writes.get(sessionKey) === next) this.writes.delete(sessionKey);
      });
    this.writes.set(sessionKey, next);
    return next;
  }

  /** Waits for every save started so far (tests delete the folder after; a save still writing made that fail). */
  async settled(): Promise<void> {
    await Promise.all(this.writes.values());
  }
}
