import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkstationStore } from "@/lib/workstations/workstation-store";

describe("WorkstationStore", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) {
      await fs.rm(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it("adds local documents via inspectDoc only (no OCR), activates one at a time, and keeps original files on remove", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-ws-"));
    dirs.push(dir);
    const pdf1 = path.join(dir, "phys.pdf");
    const pdf2 = path.join(dir, "neuro.pdf");
    await fs.writeFile(pdf1, "%PDF-1.4 phys");
    await fs.writeFile(pdf2, "%PDF-1.4 neuro");

    const inspectDoc = vi.fn(async (p: string) => ({
      format: "pdf" as const,
      pageCount: p.endsWith("phys.pdf") ? 40 : 12,
      fileSizeBytes: 15,
      mtimeMs: 1,
    }));

    const store = new WorkstationStore(path.join(dir, "workstations.json"), { inspectDoc });

    const w1 = await store.add({ filePath: pdf1, name: "Physiology II", activate: true });
    const w2 = await store.add({ filePath: pdf2, name: "Neuroscience", activate: false });

    expect(inspectDoc).toHaveBeenCalledTimes(2);
    expect(w1.active).toBe(true);
    expect(w2.active).toBe(false);

    const switched = await store.activate(w2.id, 7);
    expect(switched?.active).toBe(true);
    expect(switched?.currentPage).toBe(7);

    const all = await store.list();
    expect(all.find((w) => w.id === w1.id)?.active).toBe(false);
    expect(all.find((w) => w.id === w2.id)?.active).toBe(true);

    const clamped = await store.setPage(w2.id, 999);
    expect(clamped?.currentPage).toBe(12);

    expect(await store.remove(w1.id)).toBe(true);
    // Original file on disk must never be deleted
    await expect(fs.stat(pdf1)).resolves.toBeDefined();
  });
});
