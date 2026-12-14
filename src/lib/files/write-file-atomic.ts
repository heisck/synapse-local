import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Writes `data` to `filePath` so a reader sees the old file or the new one, never half of either: the text goes to
 * a random temp file beside it, is flushed to disk, then renamed over the target. A crash or full disk leaves the old
 * file as it was and no temp file behind. `mode` sets the new file's permissions, `dirMode` the folders it creates.
 */
export async function writeFileAtomic(filePath: string, data: string, options: { mode?: number; dirMode?: number } = {}): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, ...(options.dirMode === undefined ? {} : { mode: options.dirMode }) });
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    const handle = await fs.open(temp, "wx", options.mode ?? 0o666);
    try {
      await handle.writeFile(data, "utf-8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, filePath);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch((cleanup: unknown) => console.error("[WriteFileAtomic] could not remove a temp file", { temp, cleanup }));
    throw error;
  }
}
