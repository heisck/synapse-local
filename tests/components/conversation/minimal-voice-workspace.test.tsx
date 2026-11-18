// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MinimalVoiceWorkspace } from "@/components/conversation/minimal-voice-workspace";

describe("MinimalVoiceWorkspace", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders Synapse model/voice setup without any chat input, saves CLI commands, and toggles Voice mode", async () => {
    let helperOnline = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
      if (url === "/api/providers/command" && init?.method === "PUT") {
        return new Response(
          JSON.stringify({
            provider: {
              id: "claude-code",
              displayName: "Claude Code",
              command: "/usr/local/bin/claude",
              installed: true,
              version: "2.1.325",
            },
          }),
          { status: 200 },
        );
      }
      if (url === "http://127.0.0.1:18230/health") {
        if (!helperOnline) throw new Error("offline");
        return new Response(JSON.stringify({ name: "synapse-voice-helper", version: 1, stt: true }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MinimalVoiceWorkspace />);

    expect(screen.getByText("Synapse")).toBeTruthy();
    expect(screen.queryByText("Synapse Local")).toBeNull();
    await waitFor(() => expect(screen.getByRole("status", { name: "Voice helper offline" })).toBeTruthy());

    helperOnline = true;
    fireEvent.click(screen.getByRole("button", { name: "Recheck voice helper" }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Voice helper ready" })).toBeTruthy());
    await waitFor(() => expect(screen.getByRole("option", { name: "Claude Haiku (haiku)" })).toBeTruthy());

    // No chat log or text message composer on the opening voice screen.
    expect(screen.queryByPlaceholderText("Ask a question…")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(screen.getByRole("img", { name: "Synapse mascot" })).toBeTruthy();

    // Expand CLI command override and save a custom path.
    fireEvent.click(screen.getByRole("button", { name: /CLI command override/i }));
    fireEvent.change(screen.getByLabelText("CLI command"), {
      target: { value: "/usr/local/bin/claude" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Saved (2.1.325).")).toBeTruthy());

    // Without mediaDevices in jsdom, Voice mode shows the graceful unsupported dialog and closes cleanly.
    fireEvent.click(screen.getByRole("button", { name: "Voice mode" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Voice mode unavailable" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Voice mode unavailable" })).toBeNull());
  });
});
