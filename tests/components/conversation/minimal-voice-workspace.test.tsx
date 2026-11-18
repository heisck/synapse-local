// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MinimalVoiceWorkspace } from "@/components/conversation/minimal-voice-workspace";

function sseResponse(events: Array<{ event: string; data: unknown }>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const item of events) {
        controller.enqueue(encoder.encode(`event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

describe("MinimalVoiceWorkspace", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads providers/models, sends a text turn, and toggles Voice mode", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/providers") {
        return new Response(
          JSON.stringify({
            providers: [
              { id: "claude-code", displayName: "Claude Code", command: "claude", installed: true, version: "2.1.325" },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("/api/providers/models")) {
        return new Response(
          JSON.stringify({
            modelList: {
              providerId: "claude-code",
              source: "aliases",
              models: [{ id: "haiku", label: "Claude Haiku" }],
            },
          }),
          { status: 200 },
        );
      }
      if (url === "http://127.0.0.1:18230/health") {
        return new Response(JSON.stringify({ name: "synapse-voice-helper", version: 1, stt: true }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        return sseResponse([
          { event: "text", data: { text: "Water crosses a membrane." } },
          { event: "done", data: { sessionId: "sess-text-1" } },
        ]);
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MinimalVoiceWorkspace />);

    await waitFor(() => expect(screen.getByText("Pocket TTS ready")).toBeTruthy());
    await waitFor(() => expect(screen.getByRole("option", { name: "Claude Haiku (haiku)" })).toBeTruthy());

    // Turn off Speak for this text-only turn test.
    fireEvent.click(screen.getByLabelText("Speak"));
    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "Explain osmosis" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(screen.getByText("Water crosses a membrane.")).toBeTruthy());
    expect(screen.getByText("Explain osmosis")).toBeTruthy();

    // Without mediaDevices in jsdom, Voice mode shows the graceful unsupported dialog and closes cleanly.
    fireEvent.click(screen.getByRole("button", { name: "Voice mode" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Voice mode unavailable" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Voice mode unavailable" })).toBeNull());
  });
});
