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
import type { CanvasState } from "@/lib/workspace/canvas-state";

/**
 * The canvas tools driven by a real fast model, in process (Codex calls our tools directly, so no app or browser is
 * needed). The full spoken run through the browser is `model-tests/e2e/spoken-canvas-sequence.mjs`.
 */
function hasCli(cmd: string): boolean {
  try {
    execFileSync(cmd, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const formula = (c: CanvasState) => c.elements.find((e) => /sqrt|√/.test(e.content) && /4\s*a\s*c/.test(e.content));
const steps = (c: CanvasState) => c.elements.find((e) => e !== formula(c) && /step|solv/i.test(`${e.id} ${e.title}`));
const example = (c: CanvasState) => c.elements.find((e) => e !== formula(c) && /example/i.test(`${e.id} ${e.title}`));
const at = (e?: { cell: { column: number; row: number } }) => e && `${e.cell.column},${e.cell.row}`;

describe("canvas tools with a fast low-reasoning model", () => {
  const dirs: string[] = [];
  afterAll(async () => {
    await disposeWarmProviderClis();
    while (dirs.length) await fs.rm(dirs.pop()!, { recursive: true, force: true });
  });

  it.skipIf(!hasCli("codex"))("builds, swaps, enlarges, hides, adds to and restores a grid, keeping state across turns", async () => {
    const catalog = await listProviderModels("codex", "codex");
    const model = catalog?.models.find((m) => /luna|mini/i.test(m.id))?.id ?? catalog?.models[0]?.id ?? "gpt-6-luna";
    const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-mt-canvas-"));
    dirs.push(workdir);
    const session = new WorkspaceSessionStore();
    const turn = async (prompt: string) => {
      const called: string[] = [];
      for await (const event of streamCodexReply({
        model,
        workingDirectory: workdir,
        workspaceTools: true,
        // Each turn is a fresh conversation: the canvas reaches the model only through the app's summary.
        systemPrompt: buildWorkspaceSystemPrompt(),
        prompt: `${describeWorkspaceNow(null, session.getState("mt"))}\n\n${prompt}`,
        onToolCall: (name, args) => {
          called.push(name);
          return executeWorkspaceTool(name, args, {
            getActiveWorkstation: async () => null,
            setWorkstationPage: async () => null,
            processPage: async () => { throw new Error("no document"); },
            getUiState: () => session.getState("mt"),
            applyCommand: (cmd) => session.applyCommand("mt", cmd),
          });
        },
      })) void event;
      return { called, canvas: session.getState("mt").canvas! };
    };

    const grid = await turn("Make a three by two grid. Put the quadratic formula in the first box, an example equation in the second, and the steps to solve it in the third.");
    expect(grid.called).toContain("put_elements");
    expect(grid.canvas.grid).toMatchObject({ columns: 3, rows: 2 });
    expect(at(formula(grid.canvas))).toBe("1,1");

    const swap = await turn("Swap the formula box with the steps box.");
    expect(at(formula(swap.canvas))).toBe(at(steps(grid.canvas)));
    expect(at(steps(swap.canvas))).toBe(at(formula(grid.canvas)));

    const wide = await turn("Make the example box two columns wide.");
    expect(example(wide.canvas)?.cell.columnSpan).toBe(2);

    const hidden = await turn("Hide the steps box.");
    expect(steps(hidden.canvas)?.hidden ?? true).toBe(true);

    const added = await turn("Add a new box with the discriminant, b squared minus four a c.");
    expect(added.canvas.elements.length).toBe(hidden.canvas.elements.length + 1);

    const undone = await turn("Undo that last change.");
    expect(undone.called).toContain("arrange_elements");
    expect(undone.canvas.elements.map((e) => e.id).sort()).toEqual(hidden.canvas.elements.map((e) => e.id).sort());
  }, 600_000);
});
