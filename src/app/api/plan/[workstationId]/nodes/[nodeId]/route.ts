import { authorPlanNode } from "@/lib/plan/author-plan-node";
import { getSharedPlanStore } from "@/lib/plan/plan-store";
import { openPlanNode } from "@/lib/plan/open-plan-node";
import { isProviderId } from "@/lib/providers/detect-installed-provider-clis";

/**
 * Loads a cached lesson/activity/exam node from disk or authors it on demand using the selected CLI model.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ workstationId: string; nodeId: string }> },
) {
  const opened = await openPlanNode(context);
  if (opened instanceof Response) return opened;
  const { workstation, map, node } = opened;
  const planStore = getSharedPlanStore();

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const force = Boolean(body.force);
  const ensureActivities = Boolean(body.ensureActivities);

  if (!force) {
    const cached = await planStore.getNodeContent(workstation.fingerprint, node.id);
    // A level id can point at a different kind of level after a rebuild; only reuse content of the same kind.
    if (cached && cached.kind === node.kind && (!ensureActivities || cached.activities.length > 0)) {
      return Response.json({ content: cached, cached: true });
    }
  }

  // Teaching levels are built on the live board by the stream route; here only questions are written for them.
  if ((node.kind === "lesson" || node.kind === "illustration") || (node.kind === "recap" && !ensureActivities)) {
    return Response.json({ error: "This level is built on the live board. Open it from the trail." }, { status: 409 });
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
      workstationId: workstation.id,
      nodeId: node.id,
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
