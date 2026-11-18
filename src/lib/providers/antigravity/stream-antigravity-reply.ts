import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { runStreamingProviderCli } from "../run-streaming-provider-cli";
import { parseAntigravityStreamLine } from "./parse-antigravity-stream-line";

/**
 * Session-only settings (never saved to the user's Antigravity config). The user's own config may auto-approve
 * every tool (`toolPermission: always-proceed`, `command(*)`); a Synapse session must not run commands or touch
 * files. Checked 2026-11-18: asked to `echo hi > proof.txt` and to write a file, both were refused, no file made.
 */
export const ANTIGRAVITY_LOCKED_DOWN_SETTINGS = {
  toolPermission: "request-review",
  allowNonWorkspaceAccess: false,
  permissions: { allow: [], deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)"] },
};

export function buildAntigravityArgs(request: Pick<ProviderReplyRequest, "model" | "sessionId">): string[] {
  return [
    "--print=", // the prompt comes on stdin (stream-json), not as an argument
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--model", request.model,
    "--disable-slash-commands",
    "--settings", JSON.stringify(ANTIGRAVITY_LOCKED_DOWN_SETTINGS),
    ...(request.sessionId ? ["--conversation", request.sessionId] : []),
  ];
}

/** The one stdin message Antigravity's stream-json input expects for a user turn. */
export function buildAntigravityStdinMessage(request: Pick<ProviderReplyRequest, "prompt" | "systemPrompt" | "sessionId">): string {
  // shortcut: agy has no system-prompt flag, so it leads the first message; upgrade if agy adds one.
  const content = request.systemPrompt && !request.sessionId ? `${request.systemPrompt}\n\n${request.prompt}` : request.prompt;
  return `${JSON.stringify({ event: "user", message: { role: "user", content } })}\n`;
}

/** Streams a reply from the signed-in Antigravity CLI with tools locked down. Throws ProviderReplyError on any failure. */
export function streamAntigravityReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  return runStreamingProviderCli({
    providerName: "Antigravity",
    logPrefix: "AntigravityReply",
    command: request.command ?? "agy",
    args: buildAntigravityArgs(request),
    stdinText: buildAntigravityStdinMessage(request),
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    signal: request.signal,
    parseLine: parseAntigravityStreamLine,
    logContext: { provider: "antigravity", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
