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

  const inspectDoc = vi.fn(async () => ({ format: "pdf" as const, pageCount: 3, fileSizeBytes: 10, mtimeMs: 1 }));

  async function tempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-ws-"));
    dirs.push(dir);
    return dir;
  }

  it("sets a corrupt workstations file aside instead of overwriting the learner's list", async () => {
    const dir = await tempDir();
    const storePath = path.join(dir, "workstations.json");
    await fs.writeFile(storePath, '{"version":1,"workstations":[{"id":"ws-1"');
    const pdf = path.join(dir, "notes.pdf");
    await fs.writeFile(pdf, "%PDF-1.4");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const store = new WorkstationStore(storePath, { inspectDoc });
    expect(await store.list()).toEqual([]);
    await store.add({ filePath: pdf, name: "Notes", activate: true });

    const aside = (await fs.readdir(dir)).filter((name) => name.startsWith("workstations.json.corrupt-"));
    expect(aside).toHaveLength(1);
    expect(await fs.readFile(path.join(dir, aside[0]), "utf-8")).toBe('{"version":1,"workstations":[{"id":"ws-1"');
    expect(error).toHaveBeenCalledWith(expect.stringContaining("[WorkstationStore] workstations file was corrupt"), expect.anything());
    expect((await store.list()).map((w) => w.name)).toEqual(["Notes"]);
    error.mockRestore();
  });

  it("lets two reads of the same corrupt file both start empty, keeping one copy aside", async () => {
    const dir = await tempDir();
    const storePath = path.join(dir, "workstations.json");
    await fs.writeFile(storePath, "{broken");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const store = new WorkstationStore(storePath, { inspectDoc });
    expect(await Promise.all([store.list(), store.list()])).toEqual([[], []]);

    expect((await fs.readdir(dir)).filter((name) => name.startsWith("workstations.json.corrupt-"))).toHaveLength(1);
    expect(error).not.toHaveBeenCalledWith(expect.stringContaining("could not set the corrupt"), expect.anything());
    error.mockRestore();
  });

  it("deletes the uploaded copy with its workstation but never a file added by path", async () => {
    const dir = await tempDir();
    const documentsDir = path.join(dir, "documents");
    await fs.mkdir(documentsDir);
    vi.stubEnv("SYNAPSE_DOCUMENTS_DIR", documentsDir);
    const uploaded = path.join(documentsDir, "ab12cd34-slides.pdf");
    const ownFile = path.join(dir, "own.pdf");
    await fs.writeFile(uploaded, "%PDF-1.4");
    await fs.writeFile(ownFile, "%PDF-1.4");
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    try {
      const store = new WorkstationStore(path.join(dir, "workstations.json"), { inspectDoc });
      const slides = await store.add({ filePath: uploaded, name: "Slides", activate: true });
      const own = await store.add({ filePath: ownFile, name: "Own", activate: false });

      await store.remove(slides.id);
      await expect(fs.stat(uploaded)).rejects.toMatchObject({ code: "ENOENT" });
      await store.remove(own.id);
      await expect(fs.stat(ownFile)).resolves.toBeDefined();
    } finally {
      vi.unstubAllEnvs();
      info.mockRestore();
    }
  });
});
