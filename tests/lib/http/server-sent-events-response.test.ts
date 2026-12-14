import { afterEach, describe, expect, it, vi } from "vitest";
import { serverSentEvent, serverSentEventsResponse } from "@/lib/http/server-sent-events-response";

afterEach(() => vi.restoreAllMocks());

const request = (signal?: AbortSignal) => new Request("http://127.0.0.1/api/test", { signal });

describe("serverSentEvent", () => {
  it("encodes one named event with JSON data and a closing blank line", () => {
    expect(new TextDecoder().decode(serverSentEvent("text", { text: "hi\nthere" }))).toBe('event: text\ndata: {"text":"hi\\nthere"}\n\n');
  });
});

describe("serverSentEventsResponse", () => {
  it("streams what the task sends, with event-stream headers, then closes", async () => {
    const response = serverSentEventsResponse(request(), async (send) => {
      send("text", { text: "a" });
      send("done", {});
    });
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(await response.text()).toBe('event: text\ndata: {"text":"a"}\n\nevent: done\ndata: {}\n\n');
  });

  it("logs a thrown error and sends it as an error event", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = serverSentEventsResponse(request(), async () => {
      throw new Error("model fell over");
    });
    expect(await response.text()).toBe('event: error\ndata: {"message":"model fell over"}\n\n');
    expect(logged).toHaveBeenCalledWith("[ServerSentEvents] the stream failed", expect.objectContaining({ url: "http://127.0.0.1/api/test" }));
  });

  it("aborts the task's signal and drops later events when the browser cancels", async () => {
    let taskSignal: AbortSignal | undefined;
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    const response = serverSentEventsResponse(request(), async (send, signal) => {
      taskSignal = signal;
      send("text", { text: "first" });
      await released;
      send("text", { text: "after cancel" });
    });
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("first");
    await reader.cancel();
    expect(taskSignal?.aborted).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 0));
  });

  it("starts with an aborted signal when the request was already aborted, and sends nothing for a thrown error", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const controller = new AbortController();
    controller.abort();
    let seen: boolean | undefined;
    const response = serverSentEventsResponse(request(controller.signal), async (send, signal) => {
      seen = signal.aborted;
      send("text", { text: "dropped" });
      throw new Error("cancelled");
    });
    expect(await response.text()).toBe("");
    expect(seen).toBe(true);
    expect(logged).not.toHaveBeenCalled();
  });
});
