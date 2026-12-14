import type { WorkstationRecord } from "../workstations/workstation-store";
import { getSharedWorkstationStore } from "../workstations/workstation-store";
import { getSharedPlanStore } from "./plan-store";
import { listAllTrailNodes, type CoursePlanMap, type PlanTrailNode } from "./plan-types";

/**
 * The workstation, built trail and level a node route asks for, or a 404 response naming which of the three is
 * missing.
 */
export async function openPlanNode(context: { params: Promise<{ workstationId: string; nodeId: string }> }): Promise<
  { workstation: WorkstationRecord; map: CoursePlanMap; node: PlanTrailNode } | Response
> {
  const { workstationId, nodeId } = await context.params;
  const workstation = await getSharedWorkstationStore().getById(workstationId);
  if (!workstation) return Response.json({ error: "Workstation not found." }, { status: 404 });
  const map = await getSharedPlanStore().getMap(workstation.fingerprint);
  if (!map) return Response.json({ error: "Plan map has not been built yet." }, { status: 404 });
  const node = listAllTrailNodes(map).find((n) => n.id === nodeId);
  if (!node) return Response.json({ error: `Trail level "${nodeId}" not found.` }, { status: 404 });
  return { workstation, map, node };
}
