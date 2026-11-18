import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { getSharedPageScheduler } from "@/lib/workstations/page-scheduler";
import { getSharedWorkstationStore, parseWorkstationSettings } from "@/lib/workstations/workstation-store";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const refused = refuseCrossSiteRequest(request, "WorkstationDetailRoute");
  if (refused) return refused;

  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Body must be a JSON object." }, { status: 400 });
  }
  const settings = parseWorkstationSettings(body);
  if (typeof settings === "string") return Response.json({ error: settings }, { status: 400 });
  const hasPage = body.page !== undefined;
  const page = typeof body.page === "number" ? body.page : Number.NaN;
  if (hasPage && (!Number.isInteger(page) || page < 1)) {
    return Response.json({ error: "page must be a positive integer." }, { status: 400 });
  }
  if (!hasPage && Object.keys(settings).length === 0) {
    return Response.json({ error: "Nothing to change." }, { status: 400 });
  }

  const store = getSharedWorkstationStore();
  let updated = Object.keys(settings).length ? await store.update(id, settings) : await store.getById(id);
  if (updated && hasPage) updated = await store.setPage(id, page);
  if (!updated) return Response.json({ error: "Workstation not found." }, { status: 404 });
  if (hasPage) getSharedWorkspaceSessionStore().syncContext(id, { workstationId: id, page: updated.currentPage });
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
