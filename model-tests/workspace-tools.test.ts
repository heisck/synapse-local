import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { streamCodexReply } from "@/lib/providers/codex/stream-codex-reply";
import { listProviderModels } from "@/lib/providers/list-provider-models";
import { disposeWarmProviderClis } from "@/lib/providers/warm-provider-cli";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { buildWorkspaceSystemPrompt, describeWorkspaceNow, executeWorkspaceTool } from "@/lib/tools/workspace-tools";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

function hasCli(cmd: string): boolean {
  try {
    execFileSync(cmd, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const SAMPLE_WS: WorkstationRecord = {
  id: "ws-model-test",
  name: "Lecture Slides",
  filePath: "/tmp/lecture-slides.pdf",
  format: "pdf",
  fingerprint: "a".repeat(64),
  pageCount: 70,
  currentPage: 1,
  active: true,
  createdAt: "2026-11-18T00:00:00Z",
  lastOpenedAt: "2026-11-18T00:00:00Z",
};

describe("workspace tool selection with fast low-reasoning models", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    await disposeWarmProviderClis();
    while (tempDirs.length) {
      await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it.skipIf(!hasCli("codex"))(
    "Codex fastest available model selects show_page, set_layout, and perceive_page reliably",
    async () => {
      const catalog = await listProviderModels("codex", "codex");
      const fastestModel =
        catalog?.models.find((m) => /luna|mini/i.test(m.id))?.id ??
        catalog?.models[0]?.id ??
        "gpt-6.2-sol";
      const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-mt-codex-"));
      tempDirs.push(workdir);
      const session = new WorkspaceSessionStore();
      const called: string[] = [];

      let replyText = "";
      for await (const ev of streamCodexReply({
        model: fastestModel,
        workingDirectory: workdir,
        workspaceTools: true,
        systemPrompt: buildWorkspaceSystemPrompt(),
        prompt: `${describeWorkspaceNow(SAMPLE_WS, session.getState("mt"))}\n\nPut page 12 on the left, read what is on page 12, and tell me the heading in one short sentence.`,
        onToolCall: async (name, args) => {
          called.push(name);
          return executeWorkspaceTool(name, args, {
            getActiveWorkstation: async () => SAMPLE_WS,
            setWorkstationPage: async (_id, page) => ({ ...SAMPLE_WS, currentPage: page }),
            processPage: async (_ws, page) => ({
              page,
              format: "pdf",
              size: { width: 1280, height: 720 },
              mode: "digital-crop",
              lines: [{ text: "Hierarchical organization", position: { x: 0.05, y: 0.08, width: 0.5, height: 0.07 } }],
              elements: [
                {
                  id: "heading_1",
                  type: "heading",
                  text: "Hierarchical organization",
                  box: { x: 0.05, y: 0.08, width: 0.5, height: 0.07 },
                },
              ],
              rawText: "Hierarchical organization",
              timingsMs: { totalMs: 12 },
              rssMb: 90,
              peakMb: 95,
              engineVersion: "synapse-local-ocr-v1",
            }),
            getUiState: () => session.getState("mt"),
            applyCommand: (cmd) => session.applyCommand("mt", cmd),
          });
        },
      })) {
        if (ev.type === "text-delta") replyText += ev.text;
      }

      expect(called).toContain("show_page");
      expect(called).toContain("perceive_page");
      expect(session.getState("mt").page).toBe(12);
      expect(session.getState("mt").layout).toBe("visual-left");
      expect(replyText.toLowerCase()).toContain("hierarchical organization");
    },
    60_000,
  );
});
