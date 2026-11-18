import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InvalidDocumentPathError, validateLocalDocumentPath } from "@/lib/documents/validate-local-path";

describe("validateLocalDocumentPath", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) {
      await fs.rm(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it("rejects empty, relative, NUL-containing, missing, directory, empty-byte, and unsupported paths", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-val-"));
    dirs.push(dir);
    const emptyPdf = path.join(dir, "empty.pdf");
    const txtFile = path.join(dir, "notes.txt");
    await fs.writeFile(emptyPdf, "");
    await fs.writeFile(txtFile, "hello");

    await expect(validateLocalDocumentPath("")).rejects.toBeInstanceOf(InvalidDocumentPathError);
    await expect(validateLocalDocumentPath("relative/doc.pdf")).rejects.toBeInstanceOf(InvalidDocumentPathError);
    await expect(validateLocalDocumentPath("/tmp/bad\0.pdf")).rejects.toBeInstanceOf(InvalidDocumentPathError);
    await expect(validateLocalDocumentPath(path.join(dir, "missing.pdf"))).rejects.toBeInstanceOf(InvalidDocumentPathError);
    await expect(validateLocalDocumentPath(dir)).rejects.toBeInstanceOf(InvalidDocumentPathError);
    await expect(validateLocalDocumentPath(emptyPdf)).rejects.toBeInstanceOf(InvalidDocumentPathError);
    await expect(validateLocalDocumentPath(txtFile)).rejects.toBeInstanceOf(InvalidDocumentPathError);
  });

  it("validates a local PDF and streams a 64-char sha256 fingerprint", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-val-"));
    dirs.push(dir);
    const pdf = path.join(dir, "lecture.pdf");
    await fs.writeFile(pdf, "%PDF-1.4\n%test\n");

    const result = await validateLocalDocumentPath(pdf);
    expect(result.format).toBe("pdf");
    expect(result.fileName).toBe("lecture.pdf");
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });
});
