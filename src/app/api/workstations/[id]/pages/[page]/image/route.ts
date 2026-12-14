import { DocHelperCancelledError, getSharedDocHelperClient } from "@/lib/documents/doc-helper-client";
import { openActivePage } from "@/lib/workstations/open-active-page";

export async function GET(request: Request, context: { params: Promise<{ id: string; page: string }> }) {
  const opened = await openActivePage(context, "Only the active workstation renders pages.");
  if (opened instanceof Response) return opened;
  const { workstation, page } = opened;
  const id = workstation.id;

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
