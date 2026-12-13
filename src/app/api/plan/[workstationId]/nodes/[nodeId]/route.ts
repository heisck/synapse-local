import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { authorPlanNode } from "@/lib/plan/author-plan-node";
import { getSharedPlanStore } from "@/lib/plan/plan-store";
import { listAllTrailNodes } from "@/lib/plan/plan-types";
import { PROVIDER_IDS, type ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

/**
 * Loads a cached lesson/activity/exam node from disk or authors it on demand using the selected CLI model.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ workstationId: string; nodeId: string }> },
) {
  const refused = refuseCrossSiteRequest(request, "PlanNodeRoute");
  if (refused) return refused;

  const { workstationId, nodeId } = await context.params;
  const workstation = await getSharedWorkstationStore().getById(workstationId);
  if (!workstation) return Response.json({ error: "Workstation not found." }, { status: 404 });

  const planStore = getSharedPlanStore();
  const map = await planStore.getMap(workstation.fingerprint);
  if (!map) return Response.json({ error: "Plan map has not been built yet." }, { status: 404 });

  const node = listAllTrailNodes(map).find((n) => n.id === nodeId);
  if (!node) return Response.json({ error: `Trail level "${nodeId}" not found.` }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const force = Boolean(body.force);
  const ensureActivities = Boolean(body.ensureActivities);

  if (!force) {
    const cached = await planStore.getNodeContent(workstation.fingerprint, nodeId);
    if (cached && (!ensureActivities || cached.activities.length > 0)) {
      return Response.json({ content: cached, cached: true });
    }
  }

  const providerId = body.providerId;
  const model = typeof body.model === "string" ? body.model.trim() : "";
  if (!isProviderId(providerId) || !model) {
    return Response.json({ error: "Valid providerId and model are required to author this level." }, { status: 400 });
  }

  try {
    const progress = await planStore.getProgress(workstation.fingerprint);
    const content = await authorPlanNode({
      workstation,
      map,
      node,
      progress,
      providerId,
      model,
      force,
      ensureActivities,
      store: planStore,
      signal: request.signal,
    });
    return Response.json({ content, cached: false });
  } catch (err) {
    if (request.signal.aborted) {
      return Response.json({ cancelled: true }, { status: 499 });
    }
    console.error("[PlanNodeRoute] failed to author node", {
      workstationId,
      nodeId,
      providerId,
      model,
      error: err instanceof Error ? err.message : String(err),
    });
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to generate level content." },
      { status: 500 },
    );
  }
}
