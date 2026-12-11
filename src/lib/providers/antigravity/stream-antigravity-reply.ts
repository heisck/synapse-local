import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { runWarmProviderCliTurn } from "../warm-provider-cli";
import { logAntigravityToolActivity, parseAntigravityStreamLine } from "./parse-antigravity-stream-line";

/**
 * Session-only settings (never saved to the user's Antigravity config). The model keeps its built-in tools, including
 * reading files in its own empty folder and reading URLs. The user's own config may auto-approve every tool
 * (`toolPermission: always-proceed`, `command(*)`), so commands and file writes stay denied: nobody can review them
 * mid-voice-turn. Checked 2026-11-18: asked to `echo hi > proof.txt` and to write a file, both were refused.
 */
export const ANTIGRAVITY_LOCKED_DOWN_SETTINGS = {
  toolPermission: "request-review",
  allowNonWorkspaceAccess: false,
  permissions: { allow: [], deny: ["command(*)", "write_file(*)"] },
};

export function buildAntigravityArgs(
  request: Pick<ProviderReplyRequest, "model" | "sessionId" | "mcpServers">,
): string[] {
  const settings = request.mcpServers
    ? {
        ...ANTIGRAVITY_LOCKED_DOWN_SETTINGS,
        permissions: {
          allow: ["mcp(synapse_workspace/*)"],
          deny: ANTIGRAVITY_LOCKED_DOWN_SETTINGS.permissions.deny,
        },
      }
    : ANTIGRAVITY_LOCKED_DOWN_SETTINGS;

  return [
    "--print=", // the prompt comes on stdin (stream-json), not as an argument
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--model", request.model,
    "--disable-slash-commands",
    "--settings", JSON.stringify(settings),
    ...(request.sessionId ? ["--conversation", request.sessionId] : []),
  ];
}

/** The one stdin message Antigravity's stream-json input expects for a user turn. */
export function buildAntigravityStdinMessage(request: Pick<ProviderReplyRequest, "prompt" | "systemPrompt" | "sessionId">): string {
  // shortcut: agy has no system-prompt flag, so it leads the first message; upgrade if agy adds one.
  const content = request.systemPrompt && !request.sessionId ? `${request.systemPrompt}\n\n${request.prompt}` : request.prompt;
  return `${JSON.stringify({ event: "user", message: { role: "user", content } })}\n`;
}

/** Streams a reply from the signed-in Antigravity CLI, keeping the worker warm across matching turns. */
export function streamAntigravityReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  const command = request.command ?? "agy";
  const toolsKey = request.mcpServers ? `tools:${request.workspaceSessionKey ?? "default"}${request.toolRole ? `:${request.toolRole}` : ""}` : "";
  return runWarmProviderCliTurn({
    providerId: "antigravity",
    providerName: "Antigravity",
    logPrefix: "AntigravityReply",
    command,
    args: buildAntigravityArgs(request),
    key: `${command}\0${request.model}\0${request.workingDirectory ?? ""}\0${toolsKey}`,
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    initialStdin: buildAntigravityStdinMessage(request),
    reuseStdin: (worker) =>
      buildAntigravityStdinMessage({
        prompt: request.prompt,
        sessionId: worker.sessionId ?? request.sessionId,
      }),
    signal: request.signal,
    parseLine: parseAntigravityStreamLine,
    onRawLine: (line) => logAntigravityToolActivity(line, { model: request.model }),
    logContext: { provider: "antigravity", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
