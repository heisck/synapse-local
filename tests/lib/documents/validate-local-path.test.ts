import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InvalidDocumentPathError, validateLocalDocumentPath } from "@/lib/documents/validate-local-path";

// The validator confines nothing to a folder by design: the learner may open any document on their own machine.
// It only makes sure the path names one readable document of a kind we read, under the size limit.
describe("validateLocalDocumentPath", () => {
  let dir: string;
  const inDir = (name: string) => path.join(dir, name);

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-val-"));
    await fs.writeFile(inDir("empty.pdf"), "");
    await fs.writeFile(inDir("notes.txt"), "hello");
    await fs.writeFile(inDir("lecture.pdf"), "%PDF-1.4\n%test\n");
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it.for<[string, () => string, RegExp]>([
    ["an empty path", () => "", /path is required/],
    ["a relative path", () => "relative/doc.pdf", /absolute/],
    ["a path with a NUL byte", () => "/tmp/bad\0.pdf", /invalid characters/],
    ["a missing file", () => inDir("missing.pdf"), /not found/],
    ["a folder", () => dir, /not a readable file/],
    ["an empty file", () => inDir("empty.pdf"), /empty/],
    ["a kind we do not read", () => inDir("notes.txt"), /Unsupported file type ".txt"/],
  ])("rejects %s with a clear error", async ([, pathOf, message]) => {
    const error = await validateLocalDocumentPath(pathOf()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InvalidDocumentPathError);
    expect((error as Error).message).toMatch(message);
  });

  it("validates a local PDF and streams a 64-char sha256 fingerprint", async () => {
    const result = await validateLocalDocumentPath(inDir("lecture.pdf"));
    expect(result).toMatchObject({ format: "pdf", fileName: "lecture.pdf", filePath: await fs.realpath(inDir("lecture.pdf")) });
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses a document over 512 MB before reading a byte of it", async () => {
    // A sparse file: the size is set without writing 512 MB to disk.
    await fs.writeFile(inDir("huge.pdf"), "");
    await fs.truncate(inDir("huge.pdf"), 512 * 1024 * 1024 + 1);
    await expect(validateLocalDocumentPath(inDir("huge.pdf"))).rejects.toThrow("512 MB");
  });

  describe.skipIf(process.platform === "win32")("symlinks (Windows needs admin rights to make them)", () => {
    it("judges a link by the file it points at, so a .pdf link to a text file is refused", async () => {
      await fs.symlink(inDir("notes.txt"), inDir("looks-like.pdf"));
      await expect(validateLocalDocumentPath(inDir("looks-like.pdf"))).rejects.toThrow('Unsupported file type ".txt"');
    });

    it("refuses a link to a folder", async () => {
      await fs.mkdir(inDir("slides"));
      await fs.symlink(inDir("slides"), inDir("slides.pdf"));
      await expect(validateLocalDocumentPath(inDir("slides.pdf"))).rejects.toThrow("not a readable file");
    });

    it("opens the real file behind a link and names it by its real path", async () => {
      await fs.symlink(inDir("lecture.pdf"), inDir("shortcut"));
      const result = await validateLocalDocumentPath(inDir("shortcut"));
      expect(result).toMatchObject({ fileName: "lecture.pdf", filePath: await fs.realpath(inDir("lecture.pdf")) });
    });
  });
});
