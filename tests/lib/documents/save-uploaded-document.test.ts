import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { safeDocumentFileName, saveUploadedDocument } from "@/lib/documents/save-uploaded-document";

const bodyOf = (...chunks: string[]) => new Response(new Blob(chunks)).body as unknown as WebReadableStream<Uint8Array>;

describe("saveUploadedDocument", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-upload-"));
    process.env.SYNAPSE_DOCUMENTS_DIR = dir;
  });
  afterEach(async () => {
    delete process.env.SYNAPSE_DOCUMENTS_DIR;
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("streams the file into the documents folder under its own readable name", async () => {
    const saved = await saveUploadedDocument("Lecture 3.pdf", bodyOf("%PDF-1.4 ", "body"));
    expect(path.dirname(saved.filePath)).toBe(dir);
    expect(path.basename(saved.filePath)).toMatch(/^[0-9a-f]{8}-Lecture 3\.pdf$/);
    expect(await fs.readFile(saved.filePath, "utf8")).toBe("%PDF-1.4 body");
    expect(saved.sizeBytes).toBe(13);
  });

  it("keeps two uploads with the same name apart", async () => {
    const a = await saveUploadedDocument("slides.pdf", bodyOf("one"));
    const b = await saveUploadedDocument("slides.pdf", bodyOf("two"));
    expect(a.filePath).not.toBe(b.filePath);
  });

  it("refuses a type Synapse can't open before writing anything", async () => {
    await expect(saveUploadedDocument("notes.exe", bodyOf("MZ"))).rejects.toThrow(/Unsupported file type "\.exe"/);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it("refuses an empty file and leaves nothing behind", async () => {
    await expect(saveUploadedDocument("empty.pdf", bodyOf())).rejects.toThrow(/empty/);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it("stops a file over the limit mid-stream and removes the partial copy", async () => {
    await expect(saveUploadedDocument("big.pdf", bodyOf("12345", "67890", "abc"), 8)).rejects.toThrow(/safety limit/);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it("refuses an upload with no body", async () => {
    await expect(saveUploadedDocument("deck.pdf", null)).rejects.toThrow(/no file/);
  });
});

describe("safeDocumentFileName", () => {
  it("drops folders, including Windows ones, so a name can't climb out of the folder", () => {
    expect(safeDocumentFileName("../../etc/passwd.pdf")).toBe("passwd.pdf");
    expect(safeDocumentFileName("C:\\Users\\me\\deck.PDF")).toBe("deck.pdf");
  });

  it("replaces control and path characters and keeps letters from any language", () => {
    expect(safeDocumentFileName("Physiologie: cœur\u0000?.pdf")).toBe("Physiologie- cœur.pdf");
  });

  it("names a file with nothing usable 'document' and caps long names", () => {
    expect(safeDocumentFileName("....pdf")).toBe("document.pdf");
    expect(safeDocumentFileName(`${"a".repeat(300)}.pdf`)).toHaveLength(120);
  });
});
