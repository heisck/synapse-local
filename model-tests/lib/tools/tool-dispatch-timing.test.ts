import { describe, expect, it, vi } from "vitest";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { executeWorkspaceTool } from "@/lib/tools/workspace-tools";

/**
 * Layer 5 target "tool dispatch under 20 ms" (phase 6 chunk 2), measured on our own code: a tool call from arrival to
 * the screen command leaving the server. The spoken eval runs only on the dev server (its test hook is off in
 * production), where unoptimised code made put_elements take 25 ms median; this times the same code without a browser,
 * so the wait for the page's measurement (a browser round trip, not dispatch) is left out.
 */

const RUNS = 40;

function measureDispatch(tool: string, args: (run: number) => Record<string, unknown>, board: Record<string, unknown>[] = []) {
  const session = new WorkspaceSessionStore();
  let sentAt = 0;
  const deps = {
    getActiveWorkstation: async () => null,
    setWorkstationPage: async () => null,
    processPage: async () => { throw new Error("unused"); },
    getUiState: () => session.getState("timing"),
    applyCommand: (cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => {
      sentAt ||= performance.now();
      return session.applyCommand("timing", cmd);
    },
  };
  return async () => {
    if (board.length) await executeWorkspaceTool("put_elements", { elements: board }, deps);
    const times: number[] = [];
    for (let run = 0; run < RUNS + 5; run++) {
      sentAt = 0;
      const started = performance.now();
      const out = await executeWorkspaceTool(tool, args(run), deps);
      expect(out.ok, JSON.stringify(out.result).slice(0, 300)).toBe(true);
      // The first runs warm up the JIT, as a running server already has.
      if (run >= 5) times.push(sentAt - started);
    }
    const sorted = times.sort((a, b) => a - b);
    return { median: +sorted[Math.floor(sorted.length / 2)]!.toFixed(2), p95: +sorted[Math.ceil(sorted.length * 0.95) - 1]!.toFixed(2) };
  };
}

const textBox = (i: number, run: number) => ({ id: `b${i}`, title: `Box ${i + 1}`, content: `Round ${run}: a stack keeps the last item on top, so it comes off first.` });
// A scene widget of the size the models write (about 6 KB): plates pushed and popped over six scenes.
const sceneWidget = (run: number) => ({
  id: "stack_demo", kind: "widget", title: "A stack of plates",
  content: `<style>${".plate{width:200px;height:48px;border-radius:10px;margin:8px auto;color:#fff;font:600 22px system-ui;display:flex;align-items:center;justify-content:center}".repeat(12)}</style>`
    + Array.from({ length: 6 }, (_, s) => `<div data-scene="${s + 1}"><h2>Scene ${s + 1}, round ${run}</h2>${Array.from({ length: s + 1 }, (_, p) => `<div class="plate" style="background:hsl(${p * 50},60%,45%)">Plate ${p + 1}</div>`).join("")}<p>Push plate ${s + 1}: it goes on top.</p></div>`).join("")
    + `<script>${"{ const plates = document.querySelectorAll('.plate'); plates.forEach((p, i) => { p.dataset.index = String(i); }); }\n".repeat(20)}</script>`,
});

describe("tool dispatch time (layer 5 target: under 20 ms)", () => {
  it("dispatches put_elements and control_element well under 20 ms for one box, twenty boxes and a scene widget", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const results = {
      "put_elements (1 box)": await measureDispatch("put_elements", (run) => ({ elements: [textBox(0, run)] }))(),
      "put_elements (20 boxes)": await measureDispatch("put_elements", (run) => ({ elements: Array.from({ length: 20 }, (_, i) => textBox(i, run)) }))(),
      "put_elements (scene widget)": await measureDispatch("put_elements", (run) => ({ elements: [sceneWidget(run)] }))(),
    };
    const control = await measureDispatch("control_element", () => ({ id: "stack_demo", command: "scene", args: { n: 2 } }), [sceneWidget(0)])();
    Object.assign(results, { control_element: control });
    vi.restoreAllMocks();
    process.stdout.write(`[ToolDispatch] measured ${JSON.stringify(results)}\n`);
    for (const [tool, { p95 }] of Object.entries(results)) expect(p95, tool).toBeLessThan(20);
  });
});
