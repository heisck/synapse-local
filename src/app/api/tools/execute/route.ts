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
    role?: unknown;
  } | null;

  if (!body || typeof body.name !== "string" || !body.name) {
    return Response.json({ ok: false, result: { error: "Tool name is required." } }, { status: 400 });
  }

  const sessionKey = typeof body.sessionKey === "string" && body.sessionKey ? body.sessionKey : "default";
  const started = performance.now();
  await getSharedWorkspaceSessionStore().ensureCanvasLoaded(sessionKey);
  // The MCP server of a voice or builder session says which it is (phase 8 decision 11); anything else is no role.
  const role = body.role === "voice" || body.role === "builder" ? body.role : undefined;
  const deps = createServerToolExecutionDeps(sessionKey, request.signal, role);
  // When the first screen command went out: the dispatch the layer 5 target (under 20 ms) is about. durationMs also
  // holds what a tool waits for after it, such as put_elements waiting for the browser to measure the new board.
  let dispatchedAt: number | undefined;
  const applyCommand = deps.applyCommand;
  deps.applyCommand = (command) => {
    dispatchedAt ??= performance.now();
    return applyCommand(command);
  };
  const out = await executeWorkspaceTool(body.name, body.arguments, deps);
  const elements = (body.arguments as { elements?: unknown } | null | undefined)?.elements;
  console.info("[ToolExecute] done", {
    tool: body.name.slice(0, 60),
    ok: out.ok,
    ...(role ? { role } : {}),
    durationMs: Number((performance.now() - started).toFixed(1)),
    ...(dispatchedAt !== undefined ? { dispatchMs: Number((dispatchedAt - started).toFixed(1)) } : {}),
    ...(Array.isArray(elements) ? { boxes: elements.length } : {}),
  });

  return Response.json(out, { status: out.ok ? 200 : 400 });
}
