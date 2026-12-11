// Reads the app's dev log for the eval scripts: one step's slice, the tools the model called in it, and any problem
// lines no test looks at (a refused tool call, a widget error, a Next.js error), so a step that looked right on screen
// still reports what went wrong underneath.
import fs from "node:fs";

/** The log written since `byteOffset` (from fs.statSync(path).size): a byte offset, so slice the bytes, not characters. */
export function readLogSince(path, byteOffset) {
  return fs.readFileSync(path).subarray(byteOffset).toString("utf-8");
}

/**
 * The log as entries: a `[Prefix] message {` line with the object lines Node prints under it, or one line. Node prints
 * a short object on its first line and a long one across many, so a pattern must never assume either.
 */
export function logEntries(log) {
  const entries = [];
  // Browser logs forwarded by Next.js carry ANSI colours; a browser error is followed by a code frame (`> 44 | ...`).
  for (const line of log.replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
    const continues = entries.length && /^(\s|\}|>\s*\d+ \|)/.test(line) && !/^\s*(GET|POST|PUT|DELETE|PATCH) \//.test(line) && !/^\s*⨯/.test(line);
    if (continues) entries[entries.length - 1] += `\n${line}`;
    else if (line.trim()) entries.push(line);
  }
  return entries;
}

/** The workspace tools the model called, in order, with find_images/find_videos and a held control_element. */
export function toolsCalledInLog(log) {
  const tools = [];
  for (const entry of logEntries(log)) {
    const changed = entry.match(/canvas changed \{\s*toolName: '(\w+)'/);
    if (changed) tools.push(changed[1]);
    else if (entry.includes("control held for speech")) tools.push("control_element");
    else if (/\[FindImages\] searched Wikimedia Commons/.test(entry)) tools.push("find_images");
    else if (/\[FindVideos\] searched Wikimedia Commons/.test(entry)) tools.push("find_videos");
    else if (entry.includes("video refused")) tools.push("video_refused");
    // A keep_teaching answered at once is still a call (l9 eval: all three of Luna's were, and the step failed).
    else if (/\[WorkspaceTools\] keep_teaching (waited for the voice|answered at once)/.test(entry)) tools.push("keep_teaching");
    else if (/\[ToolExecute\] done \{\s*tool: '(show_page|hide_page)'[^}]*provider: 'codex'/s.test(entry)) tools.push(entry.match(/tool: '(\w+)'/)[1]);
    else if (/after this turn's speech \{\s*tool: '(\w+)'/.test(entry)) tools.push(entry.match(/tool: '(\w+)'/)[1]);
    else if (/\[ClaudeCodeReply\] tool use .*tool: 'mcp__synapse_workspace__(show_page|hide_page)'/s.test(entry)) tools.push(entry.match(/mcp__synapse_workspace__(\w+)/)[1]);
  }
  return tools;
}

/**
 * Why a turn was cut short by our side rather than by the model, or "" (2026-12-09: an edit under src/ hot-reloaded
 * the page mid-turn and the step was nearly blamed on the model). A recompile alone is not a failure, but it means
 * the code changed during the run: see `recompiledDuring`.
 */
export function turnInterruption(log) {
  if (!/\[ConversationStreamRoute\] client disconnected, stopping reply/.test(log)) return "";
  return recompiledDuring(log)
    ? "the dev server recompiled during this turn (src changed while the eval ran) and the page dropped the reply"
    : "the page dropped the reply before it finished";
}

/** Next.js rebuilt the app during this slice of the log: the step ran partly on different code. */
export const recompiledDuring = (log) => /✓ Compiled\b/.test(log);

// Problem lines that are expected in the eval's headless browser and say nothing about the app.
const EXPECTED_IN_EVAL = [
  /\[voice-mode\] Silero VAD failed to start: NotSupportedError/, // headless Chrome has no real microphone
  /\[VoiceHelper\] did not answer/, // the eval browser probes the helper before share-voice-helper points it at :3001
];
const PROBLEM = /\b(error|failed|refused|uncaught|unhandled|exception|timed out)\b|⨯/i;

/**
 * Problem entries in a log slice, grouped: `{ kind, count }`, most frequent first. The kind is the entry's first line
 * plus its `error:` field, with numbers and ids blurred so repeats group together.
 */
export function auditDevLog(log) {
  const counts = new Map();
  for (const entry of logEntries(log)) {
    const [first] = entry.split("\n");
    if (!PROBLEM.test(first) && !/^\s+error: '/m.test(entry)) continue;
    if (EXPECTED_IN_EVAL.some((pattern) => pattern.test(entry))) continue;
    const detail = entry.match(/^\s+error: '([^\n]*?)',?$/m)?.[1] ?? "";
    const kind = `${first.replace(/\s*\{$/, "")}${detail ? `: ${detail}` : ""}`
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/\d+(\.\d+)?/g, "N").slice(0, 200);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count);
}
