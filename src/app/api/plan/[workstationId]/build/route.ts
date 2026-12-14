import { serverSentEventsResponse } from "@/lib/http/server-sent-events-response";
import { buildCourseMap } from "@/lib/plan/build-course-map";
import { isProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

/**
 * Streams progressive Plan Mode course map generation (local OCR + sequential 20-page windows).
 * Emits `progress`, `map` (after every window so the trail renders early), `done`, or `error`.
 */
export async function POST(request: Request, context: { params: Promise<{ workstationId: string }> }) {

  const { workstationId } = await context.params;
  const workstation = await getSharedWorkstationStore().getById(workstationId);
  if (!workstation) {
    return Response.json({ error: "Workstation not found." }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const providerId = body?.providerId;
  const model = typeof body?.model === "string" ? body.model.trim() : "";
  if (!isProviderId(providerId) || !model) {
    return Response.json({ error: "Valid providerId and model are required." }, { status: 400 });
  }

  return serverSentEventsResponse(request, async (send, signal) => {
    try {
      const finalMap = await buildCourseMap({
        workstation,
        providerId,
        model,
        signal,
        onProgress: (info) => {
          send("progress", {
            stage: info.stage,
            message: info.message,
            extractedPages: info.extractedPages,
            mappedThroughPage: info.mappedThroughPage,
            totalPages: info.totalPages,
          });
          if (info.map) send("map", { map: info.map });
        },
      });
      send("done", { map: finalMap });
    } catch (err) {
      if (!signal.aborted) {
        console.error("[PlanBuildRoute] failed to build course map", {
          workstationId,
          providerId,
          model,
          error: err instanceof Error ? err.message : String(err),
        });
        send("error", { message: err instanceof Error ? err.message : "Failed to build learning plan." });
      }
    }
  });
}
