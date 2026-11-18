/** The one interface every provider adapter implements: prompt in, text deltas out. */

export interface ProviderReplyRequest {
  prompt: string;
  model: string;
  /** How to start the CLI: the user's own command name or full path. Defaults to the provider's standard name. */
  command?: string;
  /** Folder the CLI runs in. The dispatcher passes an empty one (see get-provider-working-directory.ts). */
  workingDirectory?: string;
  /** Continue an earlier conversation with this provider. */
  sessionId?: string;
  systemPrompt?: string;
  /** Aborting stops the CLI process. */
  signal?: AbortSignal;
}

export type ProviderReplyEvent =
  | { type: "text-delta"; text: string }
  | { type: "done"; sessionId: string | null; durationMs: number };

/** A failure the user should see as-is (CLI missing, unknown model, provider error). */
export class ProviderReplyError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProviderReplyError";
  }
}
