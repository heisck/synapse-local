import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { getSharedPageScheduler } from "@/lib/workstations/page-scheduler";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const refused = refuseCrossSiteRequest(request, "WorkstationActivateRoute");
  if (refused) return refused;

  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { page?: unknown } | null;
  const page = typeof body?.page === "number" && Number.isInteger(body.page) ? body.page : undefined;

  const store = getSharedWorkstationStore();
  const workstation = await store.activate(id, page);
  if (!workstation) return Response.json({ error: "Workstation not found." }, { status: 404 });

  getSharedPageScheduler().syncActiveWorkstation(workstation.id);
  getSharedWorkspaceSessionStore().syncContext(workstation.id, {
    workstationId: workstation.id,
    page: workstation.currentPage,
  });
  return Response.json({ workstation });
}
