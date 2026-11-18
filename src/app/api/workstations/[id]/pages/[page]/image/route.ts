import { DocHelperCancelledError, getSharedDocHelperClient } from "@/lib/documents/doc-helper-client";
import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

export async function GET(request: Request, context: { params: Promise<{ id: string; page: string }> }) {
  const refused = refuseCrossSiteRequest(request, "WorkstationPageImageRoute");
  if (refused) return refused;

  const { id, page: rawPage } = await context.params;
  const page = Number(rawPage);
  if (!Number.isInteger(page) || page < 1) {
    return Response.json({ error: "Invalid page number." }, { status: 400 });
  }

  const store = getSharedWorkstationStore();
  const workstation = await store.getById(id);
  if (!workstation) return Response.json({ error: "Workstation not found." }, { status: 404 });
  if (!workstation.active) {
    return Response.json({ error: "Only the active workstation renders pages." }, { status: 409 });
  }
  if (page > workstation.pageCount) {
    return Response.json({ error: `Page ${page} exceeds page count (${workstation.pageCount}).` }, { status: 400 });
  }

  const url = new URL(request.url);
  const maxSide = Number(url.searchParams.get("maxSide") ?? "1400");
  const boundedSide = Number.isFinite(maxSide) ? Math.max(320, Math.min(1600, Math.round(maxSide))) : 1400;

  try {
    const rendered = await getSharedDocHelperClient().renderPage(workstation.filePath, page, {
      maxSide: boundedSide,
      signal: request.signal,
    });
    const bytes = Buffer.from(rendered.imageBase64, "base64");
    return new Response(bytes, {
      headers: {
        "Content-Type": rendered.mimeType,
        "Cache-Control": "private, max-age=60",
        "X-Page-Width": String(rendered.width),
        "X-Page-Height": String(rendered.height),
      },
    });
  } catch (err) {
    if (err instanceof DocHelperCancelledError || request.signal.aborted) {
      return new Response(null, { status: 499 });
    }
    console.error("[WorkstationPageImageRoute] failed to render page", { id, page, error: err });
    return Response.json({ error: err instanceof Error ? err.message : "Failed to render page." }, { status: 500 });
  }
}
