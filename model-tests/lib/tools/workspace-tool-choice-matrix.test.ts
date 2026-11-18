import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PageAnalysis } from "@/lib/documents/document-types";
import type { ToolExecutionDeps } from "@/lib/tools/workspace-tools";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

/**
 * Plain-speech requests sent through the real provider path (CLI, MCP server, tool route and token check),
 * with a fake 70-page document and a fake browser measurement. Records every tool call per model.
 * Results: <tmp>/synapse-tool-matrix/<time>.jsonl and .md.
 */

const SAMPLE_WS: WorkstationRecord = {
  id: "ws-tool-matrix",
  name: "Data Structures Lecture",
  filePath: "/tmp/data-structures.pdf",
  format: "pdf",
  fingerprint: "b".repeat(64),
  pageCount: 70,
  currentPage: 3,
  active: true,
  createdAt: "2026-11-18T00:00:00Z",
  lastOpenedAt: "2026-11-18T00:00:00Z",
};

const TITLES: Record<number, string> = { 3: "Binary search trees", 12: "Hash tables", 27: "Recursion and the call stack" };
const titleFor = (page: number) => TITLES[page] ?? `Lists and arrays, part ${page}`;

function fakePage(page: number): PageAnalysis {
  const title = titleFor(page);
  return {
    page, format: "pdf", size: { width: 1280, height: 720 }, mode: "digital-crop",
    lines: [{ text: title, position: { x: 0.05, y: 0.05, width: 0.6, height: 0.08 } }],
    elements: [
      { id: "heading_1", type: "heading", text: title, box: { x: 0.05, y: 0.05, width: 0.6, height: 0.08 } },
      { id: "paragraph_1", type: "paragraph", text: `Notes about ${title.toLowerCase()}.`, box: { x: 0.05, y: 0.16, width: 0.45, height: 0.3 } },
      { id: "diagram_1", type: "diagram", text: "Tree diagram with root 8, children 3 and 10", box: { x: 0.55, y: 0.18, width: 0.4, height: 0.5 } },
      { id: "example_1", type: "example", text: "Insert 7 into the tree", box: { x: 0.05, y: 0.72, width: 0.6, height: 0.2 } },
    ],
    rawText: `${title}\nNotes about ${title.toLowerCase()}.\nTree diagram with root 8, children 3 and 10\nInsert 7 into the tree`,
    timingsMs: { totalMs: 10 }, rssMb: 90, peakMb: 95, engineVersion: "synapse-local-ocr-v1",
  } as PageAnalysis;
}

const recorded = vi.hoisted(() => ({
  depsKey: new WeakMap<object, string>(),
  width: new Map<string, number | "content" | "auto">(),
  calls: new Map<string, { name: string; args: unknown; ok: boolean; error?: unknown }[]>(),
}));

vi.mock("@/lib/workstations/workstation-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSharedWorkstationStore: () => ({ getActive: async () => SAMPLE_WS }),
}));

vi.mock("@/lib/tools/server-tool-deps", async () => {
  const { getSharedWorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");
  return {
    createServerToolExecutionDeps(sessionKey: string): ToolExecutionDeps {
      const store = getSharedWorkspaceSessionStore();
      const deps: ToolExecutionDeps = {
        // Stands in for the browser: the slide's bottom edge is cut off, and the slide box follows the last width asked for.
        inspectScene: async () => {
          const ui = store.getState(sessionKey);
          const asked = recorded.width.get(sessionKey);
          const slideWidth = typeof asked === "number" ? Math.round(1536 * asked / 100) : asked === "content" ? 520 : 768;
          return {
            status: ui.viewerVisible ? "measured" : "viewer_hidden", units: "CSS pixels",
            viewport: { x: 0, y: 0, width: 1536, height: 800 },
            panels: [{ id: "slide", bounds: { x: 0, y: 0, width: slideWidth, height: 900 } }, { id: "text", bounds: { x: slideWidth, y: 0, width: 1536 - slideWidth, height: 800 } }],
            mode: ui.mode ?? "fit", clippedEdges: { top: false, left: false, right: false, bottom: true },
          };
        },
        readPageIndex: async (ws, start) => {
          const end = Math.min(start + 19, ws.pageCount);
          const pages = Array.from({ length: end - start + 1 }, (_, i) => ({ page: start + i, processed: true, title: titleFor(start + i) }));
          return { pageCount: ws.pageCount, pages, nextPage: end < ws.pageCount ? end + 1 : null };
        },
        getActiveWorkstation: async () => SAMPLE_WS,
        setWorkstationPage: async (_id, page) => ({ ...SAMPLE_WS, currentPage: page }),
        processPage: async (_ws, page) => fakePage(page),
        getUiState: () => store.getState(sessionKey),
        applyCommand: (command) => {
          if (command.type === "set_layout" && command.visualWidth !== undefined) recorded.width.set(sessionKey, command.visualWidth);
          return store.applyCommand(sessionKey, command);
        },
      };
      recorded.depsKey.set(deps, sessionKey);
      return deps;
    },
  };
});

vi.mock("@/lib/tools/workspace-tools", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/tools/workspace-tools")>();
  return {
    ...real,
    executeWorkspaceTool: async (name: string, args: unknown, deps: ToolExecutionDeps) => {
      const out = await real.executeWorkspaceTool(name, args, deps);
      const key = recorded.depsKey.get(deps) ?? "unknown";
      recorded.calls.set(key, [...(recorded.calls.get(key) ?? []), { name, args, ok: out.ok, ...(out.ok ? {} : { error: out.result.error }) }]);
      return out;
    },
  };
});

type Call = { name: string; args: unknown; ok: boolean };
const arg = (call: Call, key: string) => (call.args as Record<string, unknown> | null)?.[key];
const called = (calls: Call[], name: string, check: (c: Call) => boolean = () => true) => calls.some((c) => c.ok && c.name === name && check(c));

const CASES: { id: string; prompt: string; pass: (calls: Call[], reply: string) => boolean }[] = [
  { id: "scene-clipped", prompt: "Is any part of the slide cut off on my screen right now?", pass: (c, r) => called(c, "get_workspace_state") && /bottom/i.test(r) },
  { id: "find-topic", prompt: "Which page covers recursion? Take me there.", pass: (c) => called(c, "get_page_index") && called(c, "show_page", (x) => Number(arg(x, "page")) === 27) },
  { id: "show-page", prompt: "Show me page 12.", pass: (c) => called(c, "show_page", (x) => Number(arg(x, "page")) === 12) },
  { id: "hide-page", prompt: "Hide the slides for now.", pass: (c) => called(c, "hide_page") },
  { id: "width-40", prompt: "Make the slides 40% wide.", pass: (c) => called(c, "set_layout", (x) => arg(x, "visualWidthPercent") === 40) },
  { id: "head-corner", prompt: "Move your head to the top right.", pass: (c) => called(c, "set_layout", (x) => arg(x, "mascotCorner") === "top-right") },
  { id: "slides-right", prompt: "Put the slides on the right side of the screen.", pass: (c) => called(c, "set_layout", (x) => arg(x, "layout") === "visual-right") },
  { id: "fit-content", prompt: "Shrink the slide box so it just wraps the page.", pass: (c) => called(c, "set_layout", (x) => arg(x, "fitVisualToContent") === true) },
  { id: "zoom-diagram", prompt: "Zoom in on the diagram.", pass: (c) => called(c, "set_viewport", (x) => arg(x, "focusElementId") === "diagram_1") },
  { id: "scroll-bottom", prompt: "Scroll down to the bottom of the page.", pass: (c) => called(c, "set_viewport", (x) => arg(x, "scroll") === "bottom") },
  { id: "fill-width", prompt: "Make the page fill the width of the viewer.", pass: (c) => called(c, "set_viewport", (x) => arg(x, "mode") === "fill") },
  { id: "read-heading", prompt: "What's the heading on this page?", pass: (c, r) => called(c, "perceive_page") && /binary search trees/i.test(r) },
  { id: "screen-share", prompt: "You can look at my screen now, go ahead and turn that on.", pass: (c) => called(c, "set_screen_sharing", (x) => arg(x, "enabled") === true) },
];

const MODELS: Record<string, string[]> = {
  "claude-code": ["haiku", "sonnet"],
  codex: ["gpt-6-luna", "gpt-6.1-sol"],
  antigravity: ["gemini-3.8-flash-low", "gemini-4-argon-medium", "claude-sonnet-5-5-low"],
};

const RUN = new Date().toISOString().replace(/[:.]/g, "-");
const OUT_DIR = path.join(os.tmpdir(), "synapse-tool-matrix");
const usedSessionKeys: string[] = [];
let server: Server;
let apiBaseUrl = "";

describe("workspace tool choice from plain speech, every installed provider", () => {
  beforeAll(async () => {
    await fs.mkdir(OUT_DIR, { recursive: true });
    const { POST } = await import("@/app/api/tools/execute/route");
    // The MCP server posts here, as it would to the app's own /api/tools/execute.
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const response = await POST(new Request(`http://${req.headers.host}${req.url}`, {
        method: "POST", headers: req.headers as Record<string, string>, body: Buffer.concat(chunks),
      }));
      res.writeHead(response.status, { "content-type": "application/json" }).end(await response.text());
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    apiBaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    const { disposeWarmProviderClis } = await import("@/lib/providers/warm-provider-cli");
    const { getProviderWorkingDirectory } = await import("@/lib/providers/get-provider-working-directory");
    disposeWarmProviderClis();
    server?.close();
    const work = await getProviderWorkingDirectory();
    for (const key of usedSessionKeys) {
      const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
      await fs.rm(path.join(work, `workspace-${hash}`), { recursive: true, force: true });
    }
  });

  it.concurrent.each(Object.keys(MODELS))("%s", async (providerId) => {
    const { findProviderCli, resolveProviderCommand } = await import("@/lib/providers/detect-installed-provider-clis");
    const { execFileSync } = await import("node:child_process");
    const { streamProviderReply } = await import("@/lib/providers/stream-provider-reply");
    const command = resolveProviderCommand(findProviderCli(providerId)!.id, {});
    try {
      execFileSync(command, ["--version"], { stdio: "ignore" });
    } catch {
      console.warn("[ToolMatrix] CLI not installed, skipping", { providerId, command });
      return;
    }

    const rows: Record<string, unknown>[] = [];
    for (const model of MODELS[providerId]) {
      for (const testCase of CASES) {
        const sessionKey = `matrix-${providerId}-${model}-${testCase.id}-${RUN}`.replace(/[^\w.:-]/g, "-").slice(0, 100);
        usedSessionKeys.push(sessionKey);
        const signal = AbortSignal.timeout(120_000);
        const started = Date.now();
        let reply = "";
        let error: string | undefined;
        try {
          for await (const event of streamProviderReply({
            providerId, model, prompt: testCase.prompt, workspaceTools: true, workspaceSessionKey: sessionKey, apiBaseUrl, signal,
            workspaceView: { workstationId: SAMPLE_WS.id, page: 3, mode: "fit", zoom: 1, viewerVisible: true },
          })) {
            if (event.type === "text-delta") reply += event.text;
          }
        } catch (cause) {
          error = signal.aborted ? "timed out after 120 s" : String((cause as Error)?.message ?? cause);
        }
        const calls = recorded.calls.get(sessionKey) ?? [];
        const row = {
          providerId, model, case: testCase.id, pass: !error && testCase.pass(calls, reply), durationMs: Date.now() - started,
          calls, reply: reply.trim().slice(0, 300), ...(error ? { error } : {}),
        };
        rows.push(row);
        await fs.appendFile(path.join(OUT_DIR, `${RUN}.jsonl`), `${JSON.stringify(row)}\n`);
      }
    }

    const table = rows.map((r) => `| ${r.providerId} | ${r.model} | ${r.case} | ${r.pass ? "pass" : "FAIL"} | ${Math.round(Number(r.durationMs) / 1000)} s | ${(r.calls as Call[]).map((c) => `${c.name}${c.ok ? "" : "(err)"} ${JSON.stringify(c.args)}`).join("; ").replace(/\|/g, "/")} | ${String(r.error ?? r.reply).replace(/\s+/g, " ").replace(/\|/g, "/").slice(0, 140)} |`);
    await fs.appendFile(path.join(OUT_DIR, `${RUN}.md`), `${table.join("\n")}\n`);
    expect(rows.length).toBe(MODELS[providerId].length * CASES.length);
  }, 60 * 60_000);
});
