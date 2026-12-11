import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";

/**
 * The learner turned the slides off or on. The page sends its view with each request, but a lesson reply runs for
 * minutes: until the next one the tools thought the slides were on, counted the unseen slide as a row and hid a
 * real box to make room for it (phase 7 r4 eval). Only a session that has had a turn is updated.
 */
export async function POST(request: Request) {
  const refusal = refuseCrossSiteRequest(request, "WorkspaceSlides");
  if (refusal) return refusal;
  const session = new URL(request.url).searchParams.get("session") ?? "";
  if (!session || session.length > 200) return Response.json({ error: "session is required." }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { hidden?: unknown } | null;
  if (!body || typeof body.hidden !== "boolean") return Response.json({ error: "Send {hidden: true or false}." }, { status: 400 });
  const store = getSharedWorkspaceSessionStore();
  if (!store.hasSession(session)) return new Response(null, { status: 204 });
  store.setSlidesShownByLearner(session, !body.hidden);
  console.info("[WorkspaceSlides] the learner turned the slides", { session, shown: !body.hidden });
  return new Response(null, { status: 204 });
}
