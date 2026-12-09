import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET, PUT } from "@/app/api/workspace/canvas/route";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { CanvasFileStore } from "@/lib/workspace/canvas-file-store";
import { EMPTY_CANVAS, putCanvasElements } from "@/lib/workspace/canvas-state";

const KEY = "__synapseLocalWorkspaceSessionStore__";
const headers = { host: "localhost:3000", origin: "http://localhost:3000" };
const call = (fn: typeof GET, query: string, extra: Record<string, string> = {}) =>
  fn(new Request(`http://localhost:3000/api/workspace/canvas${query}`, { method: fn === GET ? "GET" : "DELETE", headers: { ...headers, ...extra } }));

let dir: string;
let files: CanvasFileStore;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-route-"));
  files = new CanvasFileStore(dir);
  (globalThis as Record<string, unknown>)[KEY] = new WorkspaceSessionStore(files);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  delete (globalThis as Record<string, unknown>)[KEY];
  vi.restoreAllMocks();
  await files.settled();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("/api/workspace/canvas", () => {
  it("refuses another website and a missing session", async () => {
    expect((await call(GET, "?session=ws-1", { origin: "https://evil.example" })).status).toBe(403);
    expect((await call(GET, "")).status).toBe(400);
    expect((await call(DELETE, "?session=" + "x".repeat(201))).status).toBe(400);
  });

  it("returns an empty canvas for a new session", async () => {
    expect(await (await call(GET, "?session=ws-new")).json()).toEqual({ canvas: EMPTY_CANVAS });
  });

  it("returns the canvas saved on disk after a restart, and clears it (file too) on DELETE", async () => {
    const change = putCanvasElements(EMPTY_CANVAS, [{ id: "formula", kind: "equation", content: "x=1" }], 2, 1);
    if (!change.ok) throw new Error(change.error);
    await files.save("ws-1", change.canvas);
    expect((await (await call(GET, "?session=ws-1")).json()).canvas).toEqual(change.canvas);
    expect((await call(DELETE, "?session=ws-1")).status).toBe(200);
    expect((await (await call(GET, "?session=ws-1")).json()).canvas).toEqual(EMPTY_CANVAS);
    await vi.waitFor(async () => expect(await new CanvasFileStore(dir).load("ws-1")).toEqual(EMPTY_CANVAS));
  });

  it("replaces the canvas with a sent one, dropping malformed boxes, and refuses bad bodies", async () => {
    const put = (body: unknown, extra: Record<string, string> = {}) => PUT(new Request("http://localhost:3000/api/workspace/canvas?session=ws-2", { method: "PUT", headers: { ...headers, ...extra }, body: JSON.stringify(body) }));
    const canvas = { grid: { columns: 2, rows: 1 }, elements: [
      { id: "stack", kind: "ui", title: "", content: "", data: { root: "v", elements: { v: { type: "ArrayView", props: { items: [1] } } } }, cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } },
      { id: "bad", kind: "ui", title: "", content: "", data: { root: "x", elements: {} }, cell: { column: 2, row: 1, columnSpan: 1, rowSpan: 1 } },
    ] };
    const sent = await (await put({ canvas })).json();
    expect(sent.canvas.elements.map((e: { id: string }) => e.id)).toEqual(["stack"]);
    expect((await (await call(GET, "?session=ws-2")).json()).canvas).toEqual(sent.canvas);
    expect((await put({ nope: 1 })).status).toBe(400);
    expect((await put({ canvas }, { origin: "https://evil.example" })).status).toBe(403);
  });
});
