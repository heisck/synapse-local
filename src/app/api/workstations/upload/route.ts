import fs from "node:fs/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { saveUploadedDocument } from "@/lib/documents/save-uploaded-document";
import { InvalidDocumentPathError, MAX_DOCUMENT_BYTES } from "@/lib/documents/validate-local-path";
import { getSharedPageScheduler } from "@/lib/workstations/page-scheduler";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

/**
 * The Upload button: the page sends the picked file as the raw body (`?fileName=` and an optional `?name=` for the
 * workstation). It is copied into Synapse's documents folder on this machine and opened as a new workstation.
 */
export async function POST(request: Request) {
  const refused = refuseCrossSiteRequest(request, "UploadDocument");
  if (refused) return refused;
  const url = new URL(request.url);
  const fileName = url.searchParams.get("fileName")?.trim();
  const name = url.searchParams.get("name")?.trim() || undefined;
  if (!fileName) return Response.json({ error: "The upload needs the file's name." }, { status: 400 });
  const declared = Number(request.headers.get("content-length"));
  if (declared > MAX_DOCUMENT_BYTES) return Response.json({ error: "Document exceeds the 512 MB local safety limit." }, { status: 413 });

  const started = performance.now();
  try {
    const saved = await saveUploadedDocument(fileName, request.body as WebReadableStream<Uint8Array> | null);
    const workstation = await getSharedWorkstationStore()
      .add({ filePath: saved.filePath, name: name ?? fileName.replace(/\.[^.]+$/, ""), activate: true })
      .catch(async (error: unknown) => {
        // The copy is only kept for a workstation that opened; a file Synapse can't read is not left behind.
        await fs.rm(saved.filePath, { force: true }).catch((cleanup) => console.error("[UploadDocument] could not remove a refused upload", { cleanup }));
        throw error;
      });
    if (workstation.active) getSharedPageScheduler().syncActiveWorkstation(workstation.id);
    console.info("[UploadDocument] saved and opened", { fileName: fileName.slice(0, 120), sizeBytes: saved.sizeBytes, durationMs: Math.round(performance.now() - started) });
    return Response.json({ workstation }, { status: 201 });
  } catch (error) {
    if (error instanceof InvalidDocumentPathError) {
      console.warn("[UploadDocument] refused", { fileName: fileName.slice(0, 120), reason: error.message });
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("[UploadDocument] failed", { fileName: fileName.slice(0, 120), error });
    return Response.json({ error: error instanceof Error ? error.message : "Could not save the document." }, { status: 500 });
  }
}
