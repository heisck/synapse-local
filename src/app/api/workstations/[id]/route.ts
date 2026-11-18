import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { getSharedPageScheduler } from "@/lib/workstations/page-scheduler";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const refused = refuseCrossSiteRequest(request, "WorkstationDetailRoute");
  if (refused) return refused;

  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as { page?: unknown } | null;
  const page = typeof body?.page === "number" ? body.page : Number.NaN;
  if (!Number.isInteger(page) || page < 1) {
    return Response.json({ error: "page must be a positive integer." }, { status: 400 });
  }

  const store = getSharedWorkstationStore();
  const updated = await store.setPage(id, page);
  if (!updated) return Response.json({ error: "Workstation not found." }, { status: 404 });
  getSharedWorkspaceSessionStore().syncContext(id, { workstationId: id, page: updated.currentPage });
  return Response.json({ workstation: updated });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const refused = refuseCrossSiteRequest(request, "WorkstationDetailRoute");
  if (refused) return refused;

  const { id } = await context.params;
  const store = getSharedWorkstationStore();
  const existing = await store.getById(id);
  if (!existing) return Response.json({ error: "Workstation not found." }, { status: 404 });

  if (existing.active) {
    getSharedPageScheduler().syncActiveWorkstation(null);
  }
  getSharedWorkspaceSessionStore().deleteSession(id);
  await store.remove(id);
  return Response.json({ removed: true, id });
}
