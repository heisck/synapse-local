import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasFileStore } from "@/lib/workspace/canvas-file-store";
import { EMPTY_CANVAS, putCanvasElements, type CanvasState } from "@/lib/workspace/canvas-state";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";

let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-store-")); });
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(dir, { recursive: true, force: true }); });

function canvas(content: string): CanvasState {
  const change = putCanvasElements(EMPTY_CANVAS, [{ id: "box", content }], 2, 2);
  if (!change.ok) throw new Error(change.error);
  return change.canvas;
}

describe("CanvasFileStore", () => {
  it("settles only after every save started before it has been written", async () => {
    const store = new CanvasFileStore(dir);
    const change = putCanvasElements(EMPTY_CANVAS, [{ id: "a", kind: "text", content: "hi" }], 2, 1);
    if (!change.ok) throw new Error(change.error);
    void store.save("s1", change.canvas);
    void store.save("s2", change.canvas);
    await store.settled();
    expect((await fs.readdir(dir)).filter((name) => name.endsWith(".json"))).toHaveLength(2);
  });

  it("saves one private file per session, never named after the session, and loads it back", async () => {
    const store = new CanvasFileStore(dir);
    await store.save("ws-secret-name", canvas("a"));
    const names = await fs.readdir(dir);
    expect(names).toHaveLength(1);
    expect(names[0]).not.toContain("secret");
    if (process.platform !== "win32") {
      expect((await fs.stat(path.join(dir, names[0]))).mode & 0o777).toBe(0o600);
    }
    expect(await new CanvasFileStore(dir).load("ws-secret-name")).toEqual(canvas("a"));
  });

  it("keeps the last of several quick saves (writes run in order)", async () => {
    const store = new CanvasFileStore(dir);
    void store.save("s", canvas("1"));
    void store.save("s", canvas("2"));
    await store.save("s", canvas("3"));
    expect((await store.load("s")).elements[0].content).toBe("3");
  });

  it("forgets a session's save queue once its saves are done, so ended sessions do not pile up", async () => {
    const store = new CanvasFileStore(dir);
    void store.save("a", canvas("1"));
    await store.save("b", canvas("2"));
    await store.save("a", null);
    expect((store as unknown as { writes: Map<string, unknown> }).writes.size).toBe(0);
  });

  it("starts empty for a missing file, and warns and starts empty for a corrupt one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new CanvasFileStore(dir);
    expect(await store.load("nobody")).toEqual(EMPTY_CANVAS);
    expect(warn).not.toHaveBeenCalled();
    await store.save("s", canvas("x"));
    const [name] = await fs.readdir(dir);
    await fs.writeFile(path.join(dir, name), "{not json");
    expect(await store.load("s")).toEqual(EMPTY_CANVAS);
    expect(warn).toHaveBeenCalled();
  });

  it("logs, and does not throw, when the folder cannot be written", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const blocker = path.join(dir, "file");
    await fs.writeFile(blocker, "");
    await new CanvasFileStore(path.join(blocker, "sub")).save("s", canvas("x"));
    expect(error).toHaveBeenCalledWith("[CanvasStore] could not save canvas", expect.anything());
  });
});

describe("WorkspaceSessionStore canvas", () => {
  it("loads the saved canvas once, keeps the canvas before the last change, and persists each change", async () => {
    const files = new CanvasFileStore(dir);
    await files.save("ws-1", canvas("saved"));
    const store = new WorkspaceSessionStore(files);
    await store.ensureCanvasLoaded("ws-1");
    expect(store.getState("ws-1").canvas?.elements[0].content).toBe("saved");
    store.applyCommand("ws-1", { type: "set_canvas", canvas: canvas("next") });
    expect(store.getState("ws-1").canvasBefore?.elements[0].content).toBe("saved");
    await store.ensureCanvasLoaded("ws-1");
    expect(store.getState("ws-1").canvas?.elements[0].content).toBe("next");
    await vi.waitFor(async () => expect((await new CanvasFileStore(dir).load("ws-1")).elements[0].content).toBe("next"));
  });

  it("deletes the saved canvas with the session", async () => {
    const files = new CanvasFileStore(dir);
    const store = new WorkspaceSessionStore(files);
    store.applyCommand("ws-2", { type: "set_canvas", canvas: canvas("x") });
    await vi.waitFor(async () => expect(await fs.readdir(dir)).toHaveLength(1));
    store.deleteSession("ws-2");
    await vi.waitFor(async () => expect(await fs.readdir(dir)).toEqual([]));
  });
});
