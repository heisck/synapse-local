import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedPlanStore } from "@/lib/plan/plan-store";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

export async function GET(request: Request, context: { params: Promise<{ workstationId: string }> }) {
  const refused = refuseCrossSiteRequest(request, "PlanGetRoute");
  if (refused) return refused;

  const { workstationId } = await context.params;
  const workstation = await getSharedWorkstationStore().getById(workstationId);
  if (!workstation) {
    return Response.json({ error: "Workstation not found." }, { status: 404 });
  }

  const planStore = getSharedPlanStore();
  const [map, progress, cachedNodeIds] = await Promise.all([
    planStore.getMap(workstation.fingerprint),
    planStore.getProgress(workstation.fingerprint),
    planStore.listCachedNodeIds(workstation.fingerprint),
  ]);

  return Response.json({ workstation, map, progress, cachedNodeIds });
}

export async function DELETE(request: Request, context: { params: Promise<{ workstationId: string }> }) {
  const refused = refuseCrossSiteRequest(request, "PlanDeleteRoute");
  if (refused) return refused;

  const { workstationId } = await context.params;
  const workstation = await getSharedWorkstationStore().getById(workstationId);
  if (!workstation) {
    return Response.json({ error: "Workstation not found." }, { status: 404 });
  }

  await getSharedPlanStore().deletePlan(workstation.fingerprint);
  return Response.json({ deleted: true });
}
