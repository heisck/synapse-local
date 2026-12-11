import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { DocumentKind } from "./document-types";

export const MAX_DOCUMENT_BYTES = 512 * 1024 * 1024;

const EXT_TO_KIND: Record<string, DocumentKind> = {
  ".pdf": "pdf",
  ".pptx": "pptx",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
};

/** The kind of document a file name says it is, or undefined for a type Synapse can't open. */
export function documentKindForFileName(fileName: string): DocumentKind | undefined {
  return EXT_TO_KIND[path.extname(fileName).toLowerCase()];
}

export const SUPPORTED_DOCUMENT_TYPES = "PDF, PPTX, PNG, JPG, or WEBP";
export const SUPPORTED_DOCUMENT_EXTENSIONS = Object.keys(EXT_TO_KIND);

export interface ValidatedLocalDocument {
  filePath: string;
  fileName: string;
  format: DocumentKind;
  sizeBytes: number;
  mtimeMs: number;
  fingerprint: string;
}

export class InvalidDocumentPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidDocumentPathError";
  }
}

/** Streams SHA-256 in chunks so large local PDFs never load whole into Node RAM. */
export async function fingerprintFileStream(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export async function validateLocalDocumentPath(rawPath: unknown): Promise<ValidatedLocalDocument> {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new InvalidDocumentPathError("A local file path is required.");
  }
  const trimmed = rawPath.trim();
  if (trimmed.includes("\0")) {
    throw new InvalidDocumentPathError("File path contains invalid characters.");
  }
  if (!path.isAbsolute(trimmed)) {
    throw new InvalidDocumentPathError("File path must be an absolute path on this machine.");
  }

  let realPath: string;
  try {
    realPath = await fs.realpath(trimmed);
  } catch {
    throw new InvalidDocumentPathError(`File not found: ${trimmed}`);
  }

  const stat = await fs.stat(realPath).catch(() => null);
  if (!stat || !stat.isFile()) {
    throw new InvalidDocumentPathError(`Path is not a readable file: ${trimmed}`);
  }
  if (stat.size <= 0) {
    throw new InvalidDocumentPathError("Document file is empty.");
  }
  if (stat.size > MAX_DOCUMENT_BYTES) {
    throw new InvalidDocumentPathError("Document exceeds the 512 MB local safety limit.");
  }

  const ext = path.extname(realPath).toLowerCase();
  const format = EXT_TO_KIND[ext];
  if (!format) {
    throw new InvalidDocumentPathError(`Unsupported file type "${ext || "(none)"}". Use ${SUPPORTED_DOCUMENT_TYPES}.`);
  }

  const fingerprint = await fingerprintFileStream(realPath);
  return {
    filePath: realPath,
    fileName: path.basename(realPath),
    format,
    sizeBytes: stat.size,
    mtimeMs: Math.trunc(stat.mtimeMs),
    fingerprint,
  };
}
