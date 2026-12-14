// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MinimalVoiceWorkspace } from "@/components/conversation/minimal-voice-workspace";

const FRAMED_SPEECH_TYPE = "application/x-synapse-audio-frames";

/** The side panel's sections start collapsed; open the ones a test uses. */
function openSections(...titles: string[]) {
  for (const title of titles) fireEvent.click(screen.getByRole("button", { name: `${title} settings` }));
}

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
  // Voice and Plan mode load on demand. Transforming them cold takes longer than a findByRole wait, so load them once
  // up front; the tests then check what the screen does, not how fast the test runner compiles.
  beforeAll(async () => {
    await Promise.all([import("@/components/voice/voice-mode"), import("@/components/plan/plan-mode")]);
  }, 30_000);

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

    // Only the rail carries the Synapse name; the page has no stray wordmark.
    expect(screen.queryByText("Synapse")).toBeNull();
    expect(screen.queryByText("Synapse Local")).toBeNull();
    expect(document.querySelectorAll("select").length).toBe(0);
    await waitFor(() => expect(screen.getByRole("status", { name: "Voice helper offline" })).toBeTruthy());

    helperOnline = true;
    fireEvent.click(screen.getByRole("button", { name: "Recheck voice helper" }));
    await waitFor(() => expect(screen.getByRole("status", { name: "Voice helper ready" })).toBeTruthy());

    // The panel's sections start collapsed.
    expect(screen.queryByRole("button", { name: "Model" })).toBeNull();
    openSections("Model", "Voice");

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
    expect(speechRequests[0]).toMatchObject({ pace: "gentle" });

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
    fireEvent.click(screen.getByRole("button", { name: /CLI command settings/i }));
    fireEvent.change(screen.getByLabelText("CLI command"), {
      target: { value: "/usr/local/bin/claude" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Saved (2.1.325).")).toBeTruthy());

    // Without mediaDevices, the learner can still listen and type.
    fireEvent.click(screen.getByRole("button", { name: "Voice mode" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Voice conversation mode" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Type a message" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hold to talk" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Voice conversation mode" })).toBeNull());

    // Remount (simulating page refresh) restores model, speech engine, and voice from localStorage.
    const stored = JSON.parse(window.localStorage.getItem("synapse-local:workspace") ?? "{}");
    expect(stored).toMatchObject({
      providerId: "claude-code",
      modelsByProvider: { "claude-code": "sonnet" },
      speechEngine: "kokoro-unchunked",
      voice: "af_bella",
    });
  }, 15_000); // the longest UI walk-through; it can pass 5 s when the whole suite runs at once

  it("shows the current workstation with its model, switches from the menu, creates on the main page, and keeps menu actions separate", async () => {
    const ws = (id: string, name: string, extra: Record<string, unknown>) => ({
      id, name, filePath: `/docs/${id}.pdf`, format: "pdf", fingerprint: "f".repeat(64),
      pageCount: 12, currentPage: 3, active: false, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z", ...extra,
    });
    let records = [
      ws("ws-a", "Cardiac deck", { active: true, pinned: true, providerId: "claude-code", model: "sonnet" }),
      ws("ws-b", "Renal notes", { group: "Physiology" }),
    ];
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body instanceof File ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined;
      if (method !== "GET") calls.push({ url, method, body });
      if (url === "/api/providers") {
        return Response.json({ providers: [{ id: "claude-code", displayName: "Claude Code", command: "claude", installed: true, version: "2" }] });
      }
      if (url.startsWith("/api/providers/models")) {
        return Response.json({ modelList: { providerId: "claude-code", source: "aliases", models: [{ id: "haiku", label: "Claude Haiku" }, { id: "sonnet", label: "Claude Sonnet" }] } });
      }
      if (url.startsWith("/api/workstations/upload?") && method === "POST") {
        const created = ws("ws-c", new URL(url, "http://local").searchParams.get("name")!, { active: true });
        records = [...records.map((w) => ({ ...w, active: false })), created];
        return Response.json({ workstation: created });
      }
      if (url === "/api/workstations") return Response.json({ workstations: records, activeId: records.find((w) => w.active)?.id ?? null });
      const activate = url.match(/^\/api\/workstations\/([^/]+)\/activate$/);
      if (activate) {
        records = records.map((w) => ({ ...w, active: w.id === activate[1] }));
        return Response.json({ workstation: records.find((w) => w.id === activate[1]) });
      }
      const one = url.match(/^\/api\/workstations\/([^/]+)$/);
      if (one && method === "PATCH") {
        records = records.map((w) => (w.id === one[1] ? { ...w, ...body } : w));
        return Response.json({ workstation: records.find((w) => w.id === one[1]) });
      }
      if (one && method === "DELETE") {
        records = records.filter((w) => w.id !== one[1]);
        return Response.json({ removed: true });
      }
      if (url.startsWith("/api/plan/")) {
        return Response.json({
          workstation: records[0],
          map: {
            version: 1,
            fingerprint: "f".repeat(64),
            workstationId: "ws-a",
            title: "Cardiac deck",
            pageCount: 12,
            mappedThroughPage: 12,
            status: "ready",
            updatedAt: "2026-12-12T00:00:00Z",
            skippedPages: [],
            sections: [
              {
                id: "sec-1",
                title: "Heart Basics",
                summary: "Chambers",
                nodes: [
                  { id: "node-1", index: 1, sectionId: "sec-1", kind: "lesson", title: "Chambers", goal: "Learn heart chambers", pages: [1, 2], concepts: ["Atria"], hasDiagram: false, estimatedMinutes: 4 },
                ],
              },
            ],
          },
          progress: { version: 1, fingerprint: "f".repeat(64), xp: 0, streak: 0, completedNodes: {}, conceptStats: {}, celebrationCursor: { lesson: 0, activity: 0, milestone: 0 }, updatedAt: "2026-12-12T00:00:00Z" },
          cachedNodeIds: [],
        });
      }
      throw new Error("offline");
    }));

    // This browser last used another model; loading must not write it over the workstation's own choice.
    window.localStorage.setItem("synapse-local:workspace", JSON.stringify({ providerId: "claude-code", modelsByProvider: { "claude-code": "haiku" } }));
    render(<MinimalVoiceWorkspace />);
    // The last active workstation opens straight away, with its own model, the mascot and voice mode.
    expect(await screen.findByRole("heading", { name: "Cardiac deck" })).toBeTruthy();
    openSections("Model");
    await waitFor(() => expect(screen.getByRole("button", { name: "Model" }).textContent).toContain("Claude Sonnet"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);
    expect(screen.getByRole("button", { name: "Voice mode" })).toBeTruthy();

    // Clicking the mascot flips the main button to Plan mode, which opens the full-bleed trail and hides the collapsed navbar.
    fireEvent.click(screen.getByRole("button", { name: "Switch to plan mode" }));
    expect(screen.queryByRole("button", { name: "Voice mode" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Plan mode" }));
    const plan = await screen.findByRole("dialog", { name: "Plan mode" });
    expect(screen.getByTestId("workstation-rail").hasAttribute("inert")).toBe(true);
    expect(await within(plan).findByTestId("trail-node-1")).toBeTruthy();
    // Clicking the mascot head on the trail opens the nav rail, and clicking the workstation returns to the mascot landing screen.
    fireEvent.click(within(plan).getByRole("button", { name: "Open workstations" }));
    const expandedRail = screen.getByTestId("workstation-rail");
    expect(expandedRail.getAttribute("data-expanded")).toBe("true");
    fireEvent.click(within(expandedRail).getByRole("button", { name: /^Cardiac deck/ }));
    expect(screen.queryByRole("dialog", { name: "Plan mode" })).toBeNull();
    expect(screen.getByTestId("workstation-rail").hasAttribute("inert")).toBe(false);
    // Reopening Plan mode and pressing Escape also exits cleanly.
    fireEvent.click(screen.getByRole("button", { name: "Plan mode" }));
    expect(await screen.findByRole("dialog", { name: "Plan mode" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Plan mode" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Switch to voice mode" }));
    expect(screen.getByRole("button", { name: "Voice mode" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Plan mode" })).toBeNull();
    expect(screen.queryByText(/uv run voice-helper/)).toBeNull();
    expect(screen.getByRole("region", { name: "Model and voice" })).toBeTruthy();

    // Choosing another model is remembered on this workstation.
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: /Claude Haiku/ }));
    await waitFor(() => expect(calls).toContainEqual({ url: "/api/workstations/ws-a", method: "PATCH", body: { providerId: "claude-code", model: "haiku" } }));

    // Switching from the menu.
    const rail = screen.getByRole("complementary", { name: "Workstations" });
    fireEvent.click(within(rail).getByRole("button", { name: "Renal notes" }));
    expect(await screen.findByRole("heading", { name: "Renal notes" })).toBeTruthy();
    await waitFor(() => expect(calls).toContainEqual({ url: "/api/workstations/ws-b/activate", method: "POST", body: undefined }));

    // A new workstation is made on the main page: the mascot shrinks, then a name and the Upload button.
    fireEvent.click(within(rail).getByRole("button", { name: "New workstation" }));
    expect(screen.getByRole("heading", { name: "New workstation" })).toBeTruthy();
    expect(screen.getByTestId("hero-mascot").getAttribute("data-shrunk")).toBe("true");
    expect(screen.queryByRole("button", { name: "Voice mode" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Workstation name"), { target: { value: "Neuro" } });
    fireEvent.change(screen.getByLabelText("Document"), { target: { files: [new File(["%PDF-1.4"], "neuro lecture.pdf", { type: "application/pdf" })] } });
    expect(screen.getByText("neuro lecture.pdf")).toBeTruthy();
    // Create | Cancel is one split button, Create first.
    const createActions = screen.getByRole("group", { name: "New workstation actions" });
    expect(within(createActions).getAllByRole("button").map((b) => b.textContent)).toEqual(["Create", "Cancel"]);
    expect(screen.getByRole("button", { name: "Switch to plan mode" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("heading", { name: "Neuro" })).toBeTruthy();
    expect(calls).toContainEqual(expect.objectContaining({ url: "/api/workstations/upload?fileName=neuro+lecture.pdf&name=Neuro", method: "POST" }));
    expect(screen.getByTestId("hero-mascot").getAttribute("data-shrunk")).toBe("false");

    // Clear history and remove live in the row's three-dot menu.
    fireEvent.click(within(rail).getByRole("button", { name: "Open workstations" }));
    window.localStorage.setItem("synapse-local:history:ws-a", "[]");
    window.localStorage.setItem("synapse-local:history:ws-b", "[]");
    fireEvent.click(within(rail).getByRole("button", { name: "Actions for Cardiac deck" }));
    fireEvent.click(within(rail).getByRole("menuitem", { name: /Clear history/ }));
    fireEvent.click(within(rail).getByRole("menuitem", { name: "Accept" }));
    expect(window.localStorage.getItem("synapse-local:history:ws-a")).toBeNull();
    expect(window.localStorage.getItem("synapse-local:history:ws-b")).toBe("[]");
    expect(screen.getByText(/History of Cardiac deck cleared. The model.s context and your layout are kept/)).toBeTruthy();

    // Forget model context drops this workstation's sessions under every model and reply style, and only this workstation's.
    const prefs = JSON.parse(window.localStorage.getItem("synapse-local:workspace") ?? "{}");
    window.localStorage.setItem("synapse-local:workspace", JSON.stringify({ ...prefs, sessionIdsByKey: { "claude-code:haiku:ws-a": "s1", "claude-code:sonnet:ws-a": "s2", "claude-code:haiku:parts:ws-a": "s4", "claude-code:haiku:ws-b": "s3" } }));
    window.dispatchEvent(new StorageEvent("storage", { key: "synapse-local:workspace" }));
    fireEvent.click(within(rail).getByRole("button", { name: "Actions for Cardiac deck" }));
    fireEvent.click(within(rail).getByRole("menuitem", { name: /Forget model context/ }));
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem("synapse-local:workspace")!).sessionIdsByKey).toEqual({ "claude-code:haiku:ws-b": "s3" }));

    fireEvent.click(within(rail).getByRole("button", { name: "Actions for Cardiac deck" }));
    fireEvent.click(within(rail).getByRole("menuitem", { name: /Remove workstation/ }));
    fireEvent.click(within(rail).getByRole("menuitem", { name: "Accept" }));
    await waitFor(() => expect(calls).toContainEqual({ url: "/api/workstations/ws-a", method: "DELETE", body: undefined }));
  });

  it("keeps the current workstation when switching fails, and saves a typed model once, when leaving the box", async () => {
    const ws = (id: string, name: string, extra: Record<string, unknown>) => ({
      id, name, filePath: `/docs/${id}.pdf`, format: "pdf", fingerprint: "f".repeat(64),
      pageCount: 4, currentPage: 1, active: false, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z", ...extra,
    });
    const records = [ws("ws-a", "Cardiac deck", { active: true }), ws("ws-b", "Renal notes", {})];
    const patches: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/providers") return Response.json({ providers: [{ id: "claude-code", displayName: "Claude Code", command: "claude", installed: true, version: "2" }] });
      if (url.startsWith("/api/providers/models")) return Response.json({ modelList: null });
      if (url === "/api/workstations") return Response.json({ workstations: records, activeId: "ws-a" });
      if (url.endsWith("/activate")) return new Response(null, { status: 500 });
      if (init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        return Response.json({ workstation: { ...records[0], ...JSON.parse(String(init.body)) } });
      }
      throw new Error("offline");
    }));
    render(<MinimalVoiceWorkspace />);
    expect(await screen.findByRole("heading", { name: "Cardiac deck" })).toBeTruthy();
    openSections("Model");

    fireEvent.click(within(screen.getByRole("complementary", { name: "Workstations" })).getByRole("button", { name: "Renal notes" }));
    expect(await screen.findByText(/Could not open Renal notes/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Cardiac deck" })).toBeTruthy();

    // No model list for this provider: the model is typed, and saved once when the box loses focus.
    const box = await screen.findByPlaceholderText("Enter model id");
    for (const value of ["s", "so", "son", "sonnet"]) fireEvent.change(box, { target: { value } });
    expect(patches).toEqual([]);
    fireEvent.blur(box);
    await waitFor(() => expect(patches).toEqual([{ providerId: "claude-code", model: "sonnet" }]));
  });

  it("warns instead of failing silently when the provider list or model list cannot load", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/providers") throw new TypeError("Failed to fetch");
      if (url.startsWith("/api/providers/models")) return new Response(null, { status: 500 });
      if (url === "/api/workstations") return Response.json({ workstations: [], activeId: null });
      throw new Error("offline");
    }));
    render(<MinimalVoiceWorkspace />);

    await waitFor(() => {
      expect(warn).toHaveBeenCalledWith("[Providers] could not list the installed provider CLIs", { error: "Failed to fetch" });
      expect(warn).toHaveBeenCalledWith("[Providers] could not load the model list", expect.objectContaining({ error: "HTTP 500" }));
    });
    warn.mockRestore();
  });
});
