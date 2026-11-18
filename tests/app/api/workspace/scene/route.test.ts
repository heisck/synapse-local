import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/workspace/scene/route";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";

const URL_UNDER_TEST = "http://localhost:3000/api/workspace/scene";
const post = (body: string, headers: Record<string, string> = {}) =>
  POST(new Request(URL_UNDER_TEST, {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", ...headers },
    body,
  }));

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("POST /api/workspace/scene", () => {
  it("refuses a request from another website", async () => {
    expect((await post("{}", { origin: "https://evil.example" })).status).toBe(403);
  });

  it.each([
    ["malformed JSON", "{nope"],
    ["no requestId", JSON.stringify({ scene: { status: "measured" } })],
    ["a scene without status", JSON.stringify({ requestId: "r1", scene: {} })],
  ])("rejects %s with 400", async (_label, body) => {
    expect((await post(body)).status).toBe(400);
  });

  it("rejects a body over 64 KB with 413", async () => {
    expect((await post(JSON.stringify({ requestId: "r1", scene: { status: "x".repeat(70_000) } }))).status).toBe(413);
  });

  it("answers 409 for a request nobody is waiting on, and 204 when it completes a pending measurement", async () => {
    expect((await post(JSON.stringify({ requestId: "unknown", scene: { status: "measured" } }))).status).toBe(409);

    const store = getSharedWorkspaceSessionStore();
    let requestId = "";
    const unsubscribe = store.subscribe("scene-route-test", (cmd) => {
      if (cmd.type === "inspect_scene") requestId = cmd.requestId;
    });
    const pending = store.inspectScene("scene-route-test");
    expect((await post(JSON.stringify({ requestId, scene: { status: "measured", page: 1 } }))).status).toBe(204);
    expect(await pending).toEqual({ status: "measured", page: 1 });
    unsubscribe();
  });
});
