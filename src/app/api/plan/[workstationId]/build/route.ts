import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { buildCourseMap } from "@/lib/plan/build-course-map";
import { PROVIDER_IDS, type ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";

function sse(event: string, data: object): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

/**
 * Streams progressive Plan Mode course map generation (local OCR + sequential 20-page windows).
 * Emits `progress`, `map` (after every window so the trail renders early), `done`, or `error`.
 */
export async function POST(request: Request, context: { params: Promise<{ workstationId: string }> }) {
  const refused = refuseCrossSiteRequest(request, "PlanBuildRoute");
  if (refused) return refused;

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

  const abortController = new AbortController();
  const onAbort = () => abortController.abort();
  if (request.signal.aborted) abortController.abort();
  else request.signal.addEventListener("abort", onAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: string, data: object) => {
        if (closed || abortController.signal.aborted) return;
        try {
          controller.enqueue(sse(event, data));
        } catch {
          closed = true;
        }
      };

      try {
        const finalMap = await buildCourseMap({
          workstation,
          providerId,
          model,
          signal: abortController.signal,
          onProgress: (info) => {
            send("progress", {
              stage: info.stage,
              message: info.message,
              extractedPages: info.extractedPages,
              mappedThroughPage: info.mappedThroughPage,
              totalPages: info.totalPages,
            });
            if (info.map) {
              send("map", { map: info.map });
            }
          },
        });
        send("done", { map: finalMap });
      } catch (err) {
        if (!abortController.signal.aborted) {
          console.error("[PlanBuildRoute] failed to build course map", {
            workstationId,
            providerId,
            model,
            error: err instanceof Error ? err.message : String(err),
          });
          send("error", { message: err instanceof Error ? err.message : "Failed to build learning plan." });
        }
      } finally {
        request.signal.removeEventListener("abort", onAbort);
        if (!closed) {
          closed = true;
          controller.close();
        }
      }
    },
    cancel() {
      abortController.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
