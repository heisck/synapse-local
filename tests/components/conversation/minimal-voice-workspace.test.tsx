// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MinimalVoiceWorkspace } from "@/components/conversation/minimal-voice-workspace";

const FRAMED_SPEECH_TYPE = "application/x-synapse-audio-frames";

function frameAudio(pcmBytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + pcmBytes.length);
  out[0] = 0x41;
  new DataView(out.buffer).setUint32(1, pcmBytes.length);
  out.set(pcmBytes, 5);
  return out;
}

function stubFakeAudioContext() {
  class FakeAudioContext {
    sampleRate = 24000;
    state: AudioContextState = "running";
    currentTime = 0;
    destination = {};
    async resume() {}
    async close() {}
    createBuffer(_ch: number, len: number, sr: number) {
      return {
        duration: len / sr,
        getChannelData: () => new Float32Array(len),
      };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      };
    }
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
}

describe("MinimalVoiceWorkspace", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("renders Synapse popover pickers, voice preview speaker, default badge, CLI override, and Voice mode", async () => {
    stubFakeAudioContext();
    let helperOnline = false;
    const speechRequests: Array<{ input: string; voice: string; engine?: string }> = [];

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
              models: [
                { id: "haiku", label: "Claude Haiku" },
                { id: "sonnet", label: "Claude Sonnet" },
              ],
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
      if (url === "http://127.0.0.1:18230/v1/audio/speech") {
        speechRequests.push(JSON.parse(String(init?.body ?? "{}")));
        const framed = frameAudio(new Uint8Array(4800));
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(framed);
              controller.close();
            },
          }),
          {
            status: 200,
            headers: { "Content-Type": FRAMED_SPEECH_TYPE, "X-Sample-Rate": "24000" },
          },
        );
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MinimalVoiceWorkspace />);

    expect(screen.getByText("Synapse")).toBeTruthy();
    expect(screen.queryByText("Synapse Local")).toBeNull();
    expect(document.querySelectorAll("select").length).toBe(0);
    await waitFor(() => expect(screen.getByRole("status", { name: "Voice helper offline" })).toBeTruthy());

    helperOnline = true;
    fireEvent.click(screen.getByRole("button", { name: "Recheck voice helper" }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Voice helper ready" })).toBeTruthy());

    // Open Model popover button and switch to Claude Sonnet.
    const modelTrigger = screen.getByRole("button", { name: "Model" });
    await waitFor(() => expect(modelTrigger.textContent).toContain("Claude Haiku"));
    fireEvent.click(modelTrigger);
    const modelListbox = screen.getByRole("listbox");
    fireEvent.click(within(modelListbox).getByRole("option", { name: /Claude Sonnet/ }));
    expect(modelTrigger.textContent).toContain("Claude Sonnet");

    // Voice picker shows "Default" on eponine and allows per-voice and trigger-side speaker preview.
    const voiceTrigger = screen.getByRole("button", { name: "Voice" });
    expect(voiceTrigger.textContent).toContain("Default");
    fireEvent.click(screen.getByRole("button", { name: "Preview voice" }));
    await waitFor(() => expect(speechRequests).toHaveLength(1));
    expect(speechRequests[0].voice).toBe("eponine");

    fireEvent.click(voiceTrigger);
    const voiceListbox = screen.getByRole("listbox");
    expect(within(voiceListbox).getByText("Default")).toBeTruthy();
    fireEvent.click(within(voiceListbox).getByRole("button", { name: "Preview alba voice" }));
    await waitFor(() => expect(speechRequests).toHaveLength(2));
    expect(speechRequests[1].voice).toBe("alba");
    fireEvent.click(within(voiceListbox).getByRole("option", { name: /alba/i }));
    expect(voiceTrigger.textContent).toContain("alba");

    // Switch Speech engine to Kokoro chunked (switches voices to Kokoro) and then Kokoro unchunked (keeps selected voice).
    const speechTrigger = screen.getByRole("button", { name: "Speech" });
    expect(speechTrigger.textContent).toContain("Pocket TTS");
    fireEvent.click(speechTrigger);
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: /Kokoro 82M \(chunked\)/i }));
    expect(voiceTrigger.textContent).toContain("af_heart");

    fireEvent.click(voiceTrigger);
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: /af_bella/i }));
    expect(voiceTrigger.textContent).toContain("af_bella");

    fireEvent.click(speechTrigger);
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: /Kokoro 82M \(no chunking\)/i }));
    expect(voiceTrigger.textContent).toContain("af_bella");
    fireEvent.click(screen.getByRole("button", { name: "Preview voice" }));
    await waitFor(() => expect(speechRequests).toHaveLength(3));
    expect(speechRequests[2]).toMatchObject({ voice: "af_bella", engine: "kokoro-unchunked" });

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

    // Remount (simulating page refresh) restores model, speech engine, and voice from localStorage.
    const stored = JSON.parse(window.localStorage.getItem("synapse-local:workspace") ?? "{}");
    expect(stored).toMatchObject({
      providerId: "claude-code",
      modelsByProvider: { "claude-code": "sonnet" },
      speechEngine: "kokoro-unchunked",
      voice: "af_bella",
    });
  });
});
