import { DocHelperCancelledError } from "@/lib/documents/doc-helper-client";
import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedPageScheduler, WorkstationInactiveError } from "@/lib/workstations/page-scheduler";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

export async function GET(request: Request, context: { params: Promise<{ id: string; page: string }> }) {
  const refused = refuseCrossSiteRequest(request, "WorkstationPageRoute");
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
    return Response.json({ error: "Only the active workstation can process pages." }, { status: 409 });
  }
  if (page > workstation.pageCount) {
    return Response.json({ error: `Page ${page} exceeds page count (${workstation.pageCount}).` }, { status: 400 });
  }

  const url = new URL(request.url);
  const neuralLabel = url.searchParams.get("neural") === "1";

  try {
    const analysis = await getSharedPageScheduler().requestPage(workstation, page, {
      neuralLabel,
      signal: request.signal,
    });
    return Response.json({ workstationId: workstation.id, analysis });
  } catch (err) {
    if (err instanceof WorkstationInactiveError) {
      return Response.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof DocHelperCancelledError) {
      return Response.json({ cancelled: true }, { status: 499 });
    }
    console.error("[WorkstationPageRoute] failed to process page", { id, page, error: err });
    return Response.json({ error: err instanceof Error ? err.message : "Failed to process page." }, { status: 500 });
  }
}
