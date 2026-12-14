import { DocHelperCancelledError } from "@/lib/documents/doc-helper-client";
import { getSharedPageScheduler, WorkstationInactiveError } from "@/lib/workstations/page-scheduler";
import { openActivePage } from "@/lib/workstations/open-active-page";

export async function GET(request: Request, context: { params: Promise<{ id: string; page: string }> }) {
  const opened = await openActivePage(context, "Only the active workstation can process pages.");
  if (opened instanceof Response) return opened;
  const { workstation, page } = opened;
  const id = workstation.id;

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
