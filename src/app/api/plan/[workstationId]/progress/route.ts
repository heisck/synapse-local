import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { pickCelebration } from "@/lib/plan/celebration-catalog";
import { getSharedPlanStore } from "@/lib/plan/plan-store";
import type { CelebrationTier } from "@/lib/plan/plan-types";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

function isTier(value: unknown): value is CelebrationTier {
  return value === "lesson" || value === "activity" || value === "milestone";
}

export async function POST(request: Request, context: { params: Promise<{ workstationId: string }> }) {
  const refused = refuseCrossSiteRequest(request, "PlanProgressRoute");
  if (refused) return refused;

  const { workstationId } = await context.params;
  const workstation = await getSharedWorkstationStore().getById(workstationId);
  if (!workstation) return Response.json({ error: "Workstation not found." }, { status: 404 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.nodeId !== "string" || !isTier(body.tier)) {
    return Response.json({ error: "nodeId and valid tier are required." }, { status: 400 });
  }

  const rawStars = Number(body.stars);
  const stars: 1 | 2 | 3 = rawStars >= 3 ? 3 : rawStars === 2 ? 2 : 1;
  const scorePercent = typeof body.scorePercent === "number" && Number.isFinite(body.scorePercent)
    ? Math.max(0, Math.min(100, Math.round(body.scorePercent)))
    : undefined;
  const xpEarned = typeof body.xpEarned === "number" && Number.isFinite(body.xpEarned)
    ? Math.max(0, Math.min(2000, Math.round(body.xpEarned)))
    : body.tier === "milestone" ? 150 : body.tier === "activity" ? 60 : 40;

  const conceptResults = Array.isArray(body.conceptResults)
    ? body.conceptResults
        .filter((x): x is { concept: string; correct: boolean } =>
          Boolean(x) && typeof x === "object" && typeof (x as Record<string, unknown>).concept === "string" && typeof (x as Record<string, unknown>).correct === "boolean",
        )
        .slice(0, 60)
    : [];

  const missedConcepts = Array.isArray(body.missedConcepts)
    ? body.missedConcepts.map((c) => String(c).trim()).filter(Boolean).slice(0, 30)
    : [];

  try {
    const { progress, celebrationSlot } = await getSharedPlanStore().recordNodeCompletion(workstation.fingerprint, {
      nodeId: body.nodeId,
      tier: body.tier,
      stars,
      scorePercent,
      xpEarned,
      conceptResults,
      missedConcepts,
    });
    const celebration = pickCelebration(body.tier, celebrationSlot);
    return Response.json({ progress, celebration });
  } catch (err) {
    console.error("[PlanProgressRoute] failed to save progress", {
      workstationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to save progress." },
      { status: 500 },
    );
  }
}
