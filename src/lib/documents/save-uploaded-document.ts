import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { documentKindForFileName, InvalidDocumentPathError, MAX_DOCUMENT_BYTES, SUPPORTED_DOCUMENT_TYPES } from "./validate-local-path";

/** Where documents picked with the Upload button are kept: on this machine, in Synapse's own data folder. */
export function uploadedDocumentsDir(): string {
  return process.env.SYNAPSE_DOCUMENTS_DIR?.trim() || path.join(process.env.XDG_DATA_HOME?.trim() || path.join(os.homedir(), ".local", "share"), "synapse-local", "documents");
}

/** A file name safe to keep on disk: no folders, no control or path characters, at most 120 characters. */
export function safeDocumentFileName(raw: string): string {
  const base = path.basename(raw.replaceAll("\\", "/")).normalize("NFC");
  const ext = path.extname(base).toLowerCase();
  const stem = base.slice(0, base.length - ext.length).replace(/[^\p{L}\p{N} ._()-]+/gu, "-").replace(/^[.\s-]+|[\s-]+$/g, "").slice(0, 120 - ext.length);
  return `${stem || "document"}${ext}`;
}

/**
 * Streams an uploaded document into the documents folder and returns its path. The body never sits whole in memory;
 * a body over the limit, an empty one, or a type Synapse can't open is refused and nothing is left behind.
 */
export async function saveUploadedDocument(fileName: string, body: WebReadableStream<Uint8Array> | null, maxBytes = MAX_DOCUMENT_BYTES): Promise<{ filePath: string; sizeBytes: number }> {
  const name = safeDocumentFileName(fileName);
  if (!documentKindForFileName(name)) throw new InvalidDocumentPathError(`Unsupported file type "${path.extname(name) || "(none)"}". Use ${SUPPORTED_DOCUMENT_TYPES}.`);
  if (!body) throw new InvalidDocumentPathError("The upload had no file in it.");
  const dir = uploadedDocumentsDir();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  // A short random prefix keeps two uploads of "slides.pdf" apart; the learner's own name stays readable after it.
  const filePath = path.join(dir, `${randomBytes(4).toString("hex")}-${name}`);
  const partial = `${filePath}.part`;
  let sizeBytes = 0;
  const countBytes = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      sizeBytes += chunk.length;
      done(sizeBytes > maxBytes ? new InvalidDocumentPathError(`Document exceeds the ${Math.round(maxBytes / 1024 / 1024)} MB local safety limit.`) : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body), countBytes, createWriteStream(partial, { flags: "wx" }));
    if (!sizeBytes) throw new InvalidDocumentPathError("Document file is empty.");
    await fs.rename(partial, filePath);
    return { filePath, sizeBytes };
  } catch (error) {
    await fs.rm(partial, { force: true }).catch((cleanup) => console.error("[UploadDocument] could not remove a partial upload", { partial, cleanup }));
    throw error;
  }
}
