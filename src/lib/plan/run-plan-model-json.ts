import type { ProviderId } from "../providers/detect-installed-provider-clis";
import { streamProviderReply } from "../providers/stream-provider-reply";

export interface PlanModelJsonRequest {
  providerId: ProviderId;
  model: string;
  systemPrompt: string;
  prompt: string;
  fast?: boolean;
  signal?: AbortSignal;
  label: string;
}

/**
 * Extracts the outermost JSON object or array from a model's response text,
 * tolerating markdown code fences (` ```json ... ``` `) or brief leading/trailing commentary.
 */
export function extractJsonPayload(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Model returned an empty response.");

  // Prefer fenced JSON block if present.
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) {
    return fenced[1].trim();
  }

  // Otherwise scan for the first balanced `{ ... }` or `[ ... ]`.
  const firstObj = trimmed.indexOf("{");
  const firstArr = trimmed.indexOf("[");
  let start = -1;
  if (firstObj >= 0 && firstArr >= 0) start = Math.min(firstObj, firstArr);
  else start = Math.max(firstObj, firstArr);
  if (start < 0) throw new Error("Model response did not contain JSON.");

  const open = trimmed[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return trimmed.slice(start, i + 1);
    }
  }
  return trimmed.slice(start);
}

/**
 * Runs a single headless (non-tool) turn through the user's selected CLI provider and parses JSON.
 * Logs provider, model, label, token-ish char sizes, and durationMs.
 */
export async function runPlanModelJson<T>(request: PlanModelJsonRequest): Promise<T> {
  const startedAt = Date.now();
  let raw = "";
  for await (const event of streamProviderReply({
    providerId: request.providerId,
    model: request.model,
    systemPrompt: request.systemPrompt,
    prompt: request.prompt,
    workspaceTools: false,
    talker: request.fast ?? false,
    signal: request.signal,
  })) {
    if (event.type === "text-delta") {
      raw += event.text;
    }
  }

  const durationMs = Date.now() - startedAt;
  const jsonStr = extractJsonPayload(raw);
  try {
    const parsed = JSON.parse(jsonStr) as T;
    console.info("[PlanModel]", {
      label: request.label,
      provider: request.providerId,
      model: request.model,
      promptChars: request.prompt.length,
      outputChars: raw.length,
      durationMs,
    });
    return parsed;
  } catch (err) {
    console.error("[PlanModel] failed to parse JSON", {
      label: request.label,
      provider: request.providerId,
      model: request.model,
      durationMs,
      sample: jsonStr.slice(0, 300),
      error: err instanceof Error ? err.message : String(err),
    });
    throw new Error(`Invalid JSON returned for ${request.label}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
