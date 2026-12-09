import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { auditDevLog, logEntries, readLogSince, recompiledDuring, toolsCalledInLog, turnInterruption } from "../../../model-tests/e2e/read-dev-log.mjs";

// As Node prints them: a long object wraps across lines, a short one stays on the first.
const STEP_LOG = `[WorkspaceTools] canvas changed {
  toolName: 'put_elements',
  elements: 2,
  shown: [ 'queue_demo', 'slide' ]
}
 POST /api/tools/execute 200 in 11ms (next.js: 1.8ms, application-code: 9ms)
[WorkspaceTools] canvas changed { toolName: 'control_element' }
[FindImages] searched Wikimedia Commons { query: 'heart labelled diagram', searched: 20, durationMs: 812 }
[WorkspaceTools] canvas change refused {
  toolName: 'put_elements',
  error: 'Box 1 in elements arrived empty (null), not a box.',
  argShape: { elements: [ 'null' ] }
}
[WorkspaceTools] canvas change refused {
  toolName: 'put_elements',
  error: 'Box 1 in elements arrived empty (null), not a box.',
  argShape: { elements: [ 'null' ] }
}
[browser] [voice-mode] Silero VAD failed to start: NotSupportedError: Not supported (src/components/voice/voice-mode.tsx:887:17)
[ClaudeCodeReply] status { model: 'haiku', subtype: 'status', status: 'requesting' }
 ⨯ Error: boom at step 12
`;

describe("read-dev-log", () => {
  it("blames a turn cut short by a mid-run recompile on our side, not the model (2026-12-09 luna stack step)", () => {
    const killed = "[CodexReply] first text {\n  reused: false\n}\n POST /api/conversation/stream 200 in 8.3s\n[ConversationStreamRoute] client disconnected, stopping reply { providerId: 'codex' }\n✓ Compiled in 101ms\n";
    expect(turnInterruption(killed)).toMatch(/recompiled during this turn/);
    expect(turnInterruption(killed.replace("✓ Compiled in 101ms\n", ""))).toBe("the page dropped the reply before it finished");
    expect(turnInterruption("✓ Compiled in 90ms\n[CodexReply] done {\n}\n")).toBe("");
    expect(recompiledDuring("✓ Compiled in 90ms\n")).toBe(true);
    expect(recompiledDuring("[CodexReply] done {\n}\n")).toBe(false);
  });

  it("finds a tool call whether Node printed its entry on one line or wrapped it across several (2026-12-09 eval: wrapped calls went missing)", () => {
    expect(toolsCalledInLog(STEP_LOG)).toEqual(["put_elements", "control_element", "find_images"]);
  });

  it("keeps an entry's object lines with it, and starts a new entry at a request line or a Next.js error", () => {
    const entries = logEntries(STEP_LOG);
    expect(entries[0].split("\n")).toHaveLength(5);
    expect(entries[1]).toMatch(/^ POST \/api\/tools\/execute/);
    expect(entries.at(-1)).toBe(" ⨯ Error: boom at step 12");
  });

  it("groups problem entries with their error, skips what headless Chrome always logs, and blurs numbers", () => {
    expect(auditDevLog(STEP_LOG)).toEqual([
      { kind: "[WorkspaceTools] canvas change refused: Box N in elements arrived empty (null), not a box.", count: 2 },
      { kind: " ⨯ Error: boom at step N", count: 1 },
    ]);
    expect(auditDevLog("")).toEqual([]);
  });

  it("strips the colours of forwarded browser logs and keeps a code frame with its error", () => {
    const log = "[browser] [Media] image failed to load twice {\n  url: \x1b[32m'https://x/a.png'\x1b[39m\n}\n> 44 |     else console.error(\"[Media] image failed\");\n";
    expect(logEntries(log)).toHaveLength(1);
    expect(auditDevLog(log)).toEqual([{ kind: "[browser] [Media] image failed to load twice", count: 1 }]);
  });

  it("reads a log slice by bytes, so text after a multi-byte character starts where it should", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dev-log-")), "dev.log");
    fs.writeFileSync(file, "a ⨯ b\n");
    const offset = fs.statSync(file).size;
    fs.appendFileSync(file, "after\n");
    expect(readLogSince(file, offset)).toBe("after\n");
  });
});
