import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";

export async function POST(request: Request) {
  const refusal = refuseCrossSiteRequest(request, "WorkspaceScene");
  if (refusal) return refusal;
  const raw = await request.text();
  if (raw.length > 65536) return new Response(null, { status: 413 });
  let body;
  try { body = JSON.parse(raw); } catch { return new Response(null, { status: 400 }); }
  if (!body || typeof body.requestId !== "string" || !body.scene || typeof body.scene.status !== "string") {
    return new Response(null, { status: 400 });
  }
  const accepted = getSharedWorkspaceSessionStore().receiveScene(body.requestId, body.scene);
  return new Response(null, { status: accepted ? 204 : 409 });
}
