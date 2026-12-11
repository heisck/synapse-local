import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/workspace/slides/route";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { EMPTY_CANVAS, putCanvasElements, syncSlideElement, type CanvasState } from "@/lib/workspace/canvas-state";

const post = (session: string, body: string, headers: Record<string, string> = {}) =>
  POST(new Request(`http://localhost:3000/api/workspace/slides?session=${encodeURIComponent(session)}`, {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", ...headers },
    body,
  }));

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("POST /api/workspace/slides", () => {
  it("refuses a request from another website", async () => {
    expect((await post("s", JSON.stringify({ hidden: true }), { origin: "https://evil.example" })).status).toBe(403);
  });

  it.each([
    ["no session", "", JSON.stringify({ hidden: true })],
    ["a session over 200 characters", "x".repeat(201), JSON.stringify({ hidden: true })],
    ["malformed JSON", "s", "{nope"],
    ["hidden that is not true or false", "s", JSON.stringify({ hidden: "yes" })],
  ])("rejects %s with 400", async (_label, session, body) => {
    expect((await post(session, body)).status).toBe(400);
  });

  it("tells a running lesson the learner hid the slides, and showed them again", async () => {
    const store = getSharedWorkspaceSessionStore();
    store.syncContext("slides-route-test", { viewerVisible: true, slidesHiddenByLearner: false });
    expect((await post("slides-route-test", JSON.stringify({ hidden: true }))).status).toBe(204);
    expect(store.getState("slides-route-test")).toMatchObject({ viewerVisible: false, slidesHiddenByLearner: true });
    expect((await post("slides-route-test", JSON.stringify({ hidden: false }))).status).toBe(204);
    expect(store.getState("slides-route-test")).toMatchObject({ viewerVisible: true, slidesHiddenByLearner: false });
    store.deleteSession("slides-route-test");
  });

  it("takes the slide box off a board with boxes, and brings it back when the learner shows the slides again (review)", async () => {
    const store = getSharedWorkspaceSessionStore();
    const session = "slides-route-board";
    const put = putCanvasElements(EMPTY_CANVAS, [{ id: "a", kind: "text", title: "A", content: "x" }]);
    if (!put.ok) throw new Error(put.error);
    const board: CanvasState = syncSlideElement(put.canvas, true);
    store.syncContext(session, { viewerVisible: true, slidesHiddenByLearner: false, canvas: board });
    const changesBefore = store.countScreenChanges(session);
    await post(session, JSON.stringify({ hidden: true }));
    expect(store.getState(session).canvas?.elements.find((e) => e.kind === "slide")?.hidden).toBe(true);
    await post(session, JSON.stringify({ hidden: false }));
    expect(store.getState(session).canvas?.elements.find((e) => e.kind === "slide")?.hidden).toBeFalsy();
    expect(store.getState(session).canvas?.elements.find((e) => e.id === "a")?.hidden).toBeFalsy();
    // The learner's switch is not a change the model made.
    expect(store.countScreenChanges(session)).toBe(changesBefore);
    store.deleteSession(session);
  });

  it("leaves an empty board empty when the learner shows the slides", async () => {
    const store = getSharedWorkspaceSessionStore();
    store.syncContext("slides-route-empty", { viewerVisible: false, slidesHiddenByLearner: true, canvas: EMPTY_CANVAS });
    await post("slides-route-empty", JSON.stringify({ hidden: false }));
    expect(store.getState("slides-route-empty").canvas).toBe(EMPTY_CANVAS);
    store.deleteSession("slides-route-empty");
  });

  it("does not make a session for a key that has had no turn", async () => {
    const store = getSharedWorkspaceSessionStore();
    expect((await post("never-seen", JSON.stringify({ hidden: true }))).status).toBe(204);
    expect(store.hasSession("never-seen")).toBe(false);
  });
});
