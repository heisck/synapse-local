import { timingSafeEqual } from "node:crypto";
import { getToolExecToken } from "@/lib/tools/provider-tool-adapters";
import { createServerToolExecutionDeps } from "@/lib/tools/server-tool-deps";
import { executeWorkspaceTool } from "@/lib/tools/workspace-tools";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";

function safeTokenMatch(supplied: string | null, expected: string): boolean {
  if (!supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Internal loopback endpoint used exclusively by `mcp-workspace-server.mjs`. */
export async function POST(request: Request) {
  const host = request.headers.get("host") ?? "";
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)) {
    return Response.json({ error: "Forbidden host." }, { status: 403 });
  }
  if (!safeTokenMatch(request.headers.get("x-synapse-tool-token"), getToolExecToken())) {
    return Response.json({ error: "Unauthorized tool call." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    sessionKey?: unknown;
    name?: unknown;
    arguments?: unknown;
  } | null;

  if (!body || typeof body.name !== "string" || !body.name) {
    return Response.json({ ok: false, result: { error: "Tool name is required." } }, { status: 400 });
  }

  const sessionKey = typeof body.sessionKey === "string" && body.sessionKey ? body.sessionKey : "default";
  await getSharedWorkspaceSessionStore().ensureCanvasLoaded(sessionKey);
  const out = await executeWorkspaceTool(
    body.name,
    body.arguments,
    createServerToolExecutionDeps(sessionKey, request.signal),
  );

  return Response.json(out, { status: out.ok ? 200 : 400 });
}
