import { isSafeArgumentValue } from "@/lib/conversation/parse-conversation-request";
import { sameToken } from "@/lib/http/guard-api-request";
import { getToolExecToken } from "@/lib/tools/provider-tool-adapters";
import { createServerToolExecutionDeps } from "@/lib/tools/server-tool-deps";
import { executeWorkspaceTool } from "@/lib/tools/workspace-tools";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";

/** Internal loopback endpoint used exclusively by `mcp-workspace-server.mjs`. */
export async function POST(request: Request) {
  const host = request.headers.get("host") ?? "";
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)) {
    return Response.json({ error: "Forbidden host." }, { status: 403 });
  }
  if (!sameToken(request.headers.get("x-synapse-tool-token"), getToolExecToken())) {
    return Response.json({ error: "Unauthorized tool call." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    sessionKey?: unknown;
    name?: unknown;
    role?: unknown;
    arguments?: unknown;
  } | null;

  if (!body || typeof body.name !== "string" || !body.name) {
    return Response.json({ ok: false, result: { error: "Tool name is required." } }, { status: 400 });
  }

  if (body.role !== undefined) {
    return Response.json({ ok: false, result: { error: "Separate tool roles are no longer supported." } }, { status: 400 });
  }
  if (body.sessionKey !== undefined && !isSafeArgumentValue(body.sessionKey)) {
    return Response.json({ ok: false, result: { error: "sessionKey is not valid." } }, { status: 400 });
  }
  const sessionKey = body.sessionKey ?? "default";
  const started = performance.now();
  await getSharedWorkspaceSessionStore().ensureCanvasLoaded(sessionKey);
  const deps = createServerToolExecutionDeps(sessionKey, request.signal);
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
    durationMs: Number((performance.now() - started).toFixed(1)),
    ...(dispatchedAt !== undefined ? { dispatchMs: Number((dispatchedAt - started).toFixed(1)) } : {}),
    ...(Array.isArray(elements) ? { boxes: elements.length } : {}),
    ...(!out.ok && (typeof body.arguments !== "object" || body.arguments === null) ? { rawArgType: typeof body.arguments } : {}),
  });

  return Response.json(out, { status: out.ok ? 200 : 400 });
}
