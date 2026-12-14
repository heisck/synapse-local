import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { runWarmProviderCliTurn } from "../warm-provider-cli";
import { logGeminiCliActivity, parseGeminiCliStreamLine } from "./parse-gemini-cli-stream-line";

/** The one MCP server a Gemini CLI turn may load; the user's own servers and extensions stay off. */
const GEMINI_CLI_MCP_SERVER = "synapse_workspace";

export function buildGeminiCliArgs(request: Pick<ProviderReplyRequest, "model" | "sessionId">): string[] {
  return [
    // The prompt comes on stdin, so the learner's words never become a flag.
    "--output-format", "stream-json",
    "--model", request.model,
    "--extensions", "none",
    "--allowed-mcp-server-names", GEMINI_CLI_MCP_SERVER,
    ...(request.sessionId ? ["--resume", request.sessionId] : []),
  ];
}

/** What goes on stdin. shortcut: Gemini CLI's system prompt can only be replaced whole (GEMINI_SYSTEM_MD), so ours leads the first message. */
export function buildGeminiCliStdin(request: Pick<ProviderReplyRequest, "prompt" | "systemPrompt" | "sessionId">): string {
  return request.systemPrompt && !request.sessionId ? `${request.systemPrompt}\n\n${request.prompt}` : request.prompt;
}

/**
 * Streams a reply from the signed-in Gemini CLI. One process per turn: headless Gemini CLI answers one prompt and
 * exits, and `--resume` carries the conversation. The working folder (with its settings) comes from the caller.
 */
export function streamGeminiCliReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  const context = { provider: "gemini-cli", model: request.model };
  const stdin = buildGeminiCliStdin(request);
  return runWarmProviderCliTurn({
    providerId: "gemini-cli",
    providerName: "Gemini CLI",
    logPrefix: "GeminiCliReply",
    command: request.command ?? "gemini",
    args: buildGeminiCliArgs(request),
    oneShot: true,
    key: "gemini-cli",
    initialStdin: stdin,
    reuseStdin: () => stdin,
    workingDirectory: request.workingDirectory,
    env: { GEMINI_CLI_TRUST_WORKSPACE: "true" },
    sessionId: request.sessionId,
    signal: request.signal,
    parseLine: (line) => {
      logGeminiCliActivity(line, context);
      return parseGeminiCliStreamLine(line);
    },
    logContext: { ...context, resumed: Boolean(request.sessionId) },
  });
}
