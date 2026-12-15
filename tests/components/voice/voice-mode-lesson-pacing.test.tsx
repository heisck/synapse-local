// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEEP_TEACHING_PAUSE_MS, MAX_KEPT_GOING_TURNS, VoiceMode, askedTheLearner, handedOverToTheLearner, nextLessonStep, promisedToGoOn, type LessonReplyFacts } from "@/components/voice/voice-mode";
import type { StartLocalMicVadOptions } from "@/lib/voice/local-mic-vad";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { KEEP_TEACHING_PROMPT, STALLED_LESSON_PROMPT } from "@/lib/tools/lesson-pacing";
import { makeFakeAudioContext, makeFakeMediaStream } from "../../support/fake-audio-output";
import { sseStream } from "../../support/server-sent-event-streams";

/** Turns that end the session or keep teaching (decisions 47, 48), and chained lesson turns (phase 8 decision 12). */

describe("VoiceMode lesson pacing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  describe("turns that end the session or keep teaching (decisions 47, 48)", () => {
    afterEach(() => vi.useRealTimers());

    /** Voice mode with hands-free on; each turn's stream answers with `reply(prompt)`'s events. */
    async function startVoice(reply: (prompt: string) => Array<{ event: string; data: unknown }>, onClose = vi.fn(), speechHangs = false, activeWorkstation?: WorkstationRecord) {
      vi.stubGlobal("AudioContext", makeFakeAudioContext());
      vi.spyOn(console, "info").mockImplementation(() => {});
      vi.spyOn(console, "warn").mockImplementation(() => {});
      let vadOptions: StartLocalMicVadOptions | undefined;
      const prompts: string[] = [];
      const bodies: Array<Record<string, unknown>> = [];
      const acks: unknown[] = [];
      const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/workspace/scene") {
          acks.push(JSON.parse(String(init?.body)));
          return new Response(null, { status: 204 });
        }
        if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 2, rows: 1 }, elements: [] } }), { status: 200 });
        if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Teach me the deck" }), { status: 200 });
        if (speechHangs && url.endsWith("/v1/audio/speech")) {
          // The voice is still saying the words, so nothing held for them has run yet.
          return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
        }
        if (url === "/api/conversation/stream") {
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          const prompt = String(body.prompt);
          prompts.push(prompt);
          bodies.push(body);
          return new Response(sseStream(reply(prompt), init?.signal), { status: 200, headers: { "Content-Type": "text/event-stream" } });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as unknown as typeof fetch;
      render(
        <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
          helperProbe={{ status: "ready", version: 1, stt: true }} workspaceSessionKey="ws-keep" onClose={onClose}
          openMic={async () => makeFakeMediaStream()}
          startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
          fetchImpl={fetchImpl} activeWorkstation={activeWorkstation} />,
      );
      fireEvent.click(screen.getByTestId("voice-menu-button"));
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
      await waitFor(() => expect(vadOptions).toBeDefined());
      const speak = () => act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });
      return { prompts, bodies, acks, speak, onClose };
    }
    const said = (text: string) => ({ event: "text", data: { text } });
    const done = { event: "done", data: { sessionId: "s-keep" } };
    const tool = (type: string) => ({ event: "tool", data: { type } });
    const KEPT = KEEP_TEACHING_PROMPT;

    it("closes voice mode once the turn that called end_session is over, not before", async () => {
      const { speak, onClose } = await startVoice(() => [tool("end_session"), said("Goodbye, see you soon."), done]);
      expect(onClose).not.toHaveBeenCalled();
      await speak();
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it("does not say a second goodbye written after end_session when one was said before it (Sonnet eval-deck8)", async () => {
      const { speak, onClose } = await startVoice(() => [
        said("Goodbye for now, well done today."), tool("end_session"), said(" Goodbye, and see you next time!"), done,
      ]);
      await speak();
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(console.info).toHaveBeenCalledWith("[voice-mode] end_session: dropped words after the goodbye", expect.anything());
      expect(screen.queryByText(/see you next time/)).toBeNull();
    });

    it("still says the goodbye written after end_session when nothing was said before it", async () => {
      const { speak, onClose } = await startVoice(() => [tool("end_session"), said("Goodbye, see you soon."), done]);
      vi.mocked(console.info).mockClear();
      await speak();
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(console.info).not.toHaveBeenCalledWith("[voice-mode] end_session: dropped words after the goodbye", expect.anything());
    });

    it("chains the next lesson turns inside the turn, and stops after the limit of turns in a row (phase 8 decision 12)", async () => {
      const { prompts, speak } = await startVoice(() => [said("Here is the next slide."), tool("keep_teaching"), done]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(MAX_KEPT_GOING_TURNS + 1), { timeout: 10_000 });
      expect(prompts[0]).toContain("Teach me the deck");
      expect(prompts.slice(1)).toEqual(Array(MAX_KEPT_GOING_TURNS).fill(KEPT));
      await waitFor(() => expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: waiting for the learner after the limit", expect.anything()));
      await new Promise((resolve) => setTimeout(resolve, KEEP_TEACHING_PAUSE_MS * 3));
      expect(prompts).toHaveLength(MAX_KEPT_GOING_TURNS + 1);
      // The learner speaking starts the count again.
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(2 * MAX_KEPT_GOING_TURNS + 2), { timeout: 10_000 });
      expect(prompts[MAX_KEPT_GOING_TURNS + 1]).toContain("Teach me the deck");
      expect(prompts.at(-1)).toBe(KEPT);
    });

    it("asks for the next lesson turn while the voice is still saying the last one, without the page's view (phase 8 decision 12)", async () => {
      const { prompts, bodies, speak } = await startVoice(() => prompts.length === 1
        ? [said("Here is the next slide."), tool("keep_teaching"), done]
        : [said("Which runs faster?"), done], undefined, true, deck);
      await speak();
      // The speech never ends here, so only a chained request can be the second one.
      await waitFor(() => expect(prompts).toHaveLength(2));
      expect(prompts[0]).toContain("said this aloud and speech recognition wrote it down");
      expect(prompts[1]).not.toContain("said this aloud");
      expect(prompts[1]).toContain(KEPT);
      expect(bodies[0].workspaceView).toBeDefined();
      expect(bodies[1].workspaceView).toBeUndefined();
      expect(bodies[1]).toMatchObject({ workspaceTools: true, workspaceSessionKey: "ws-keep" });
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: next lesson turn", expect.objectContaining({ chained: true }));
    });

    it("goes on after a reply that keep_teaching ended at the part cap, without saying the recap written after it (r4 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => prompts.length === 1
        ? [said("That is slide six."), { event: "tool", data: { type: "keep_teaching", endsReply: true } },
          said(" So far we covered slides one to six. Say the word and I'll pick up at slide seven."), done]
        : [said("Slide seven."), done]);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      expect(prompts[1]).toBe(KEPT);
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching ended the reply: dropped words after it", expect.anything());
      expect(screen.queryByText(/So far we covered/)).toBeNull();
    });

    it("still goes on when a refused put_elements streams board previews after keep_teaching ended the reply (review)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => prompts.length === 1
        ? [said("That is slide six."), { event: "tool", data: { type: "keep_teaching", endsReply: true } },
          { event: "tool", data: { type: "preview_canvas", canvas: null } }, done]
        : [said("Slide seven."), done]);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      expect(prompts[1]).toBe(KEPT);
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching ended the reply: dropped a tool event after it", { type: "preview_canvas" });
    });

    it("tells the waiting keep_teaching call once the voice has said the words before it (decision 48)", async () => {
      const { prompts, acks, speak } = await startVoice(() => [
        said("Here is the first slide."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } },
        said("And here is the second."), done,
      ]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(1));
      await waitFor(() => expect(acks).toEqual([{ requestId: "wait-1", scene: { status: "voice_caught_up" } }]), { timeout: 4000 });
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: the voice caught up", expect.objectContaining({ at: "Here is the first slide.".length }));
    });

    it("tells a waiting keep_teaching the turn was interrupted, not that the voice caught up, when the learner speaks (review)", async () => {
      const { prompts, acks, speak } = await startVoice(() => prompts.length === 1
        ? [said("Here is the first slide, and it has a long sentence to say."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } }, { event: "hang", data: {} }]
        : [said("Sure."), done], undefined, true);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(acks).toEqual([]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(2));
      await waitFor(() => expect(acks).toContainEqual({ requestId: "wait-1", scene: { status: "interrupted" } }));
      expect(acks).not.toContainEqual({ requestId: "wait-1", scene: { status: "voice_caught_up" } });
    });

    it("does not go on by itself when the reply went on after a waiting keep_teaching and ended without another (review)", async () => {
      // A waited call is mid-reply; only a reply that ends at keep_teaching goes on. After slide 53 Haiku closed the
      // lesson, and the browser still started a turn that said there was nothing left to teach.
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => [
        said("Slide fifty-two."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } },
        { event: "tool", data: { type: "show_page", page: 53, workstationId: null } },
        said("And that was the last slide of the deck."), done,
      ]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(1));
      await waitFor(() => expect(screen.getAllByText("Listening, just talk").length).toBeGreaterThan(0));
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(1);
    });

    it("goes on by itself when the reply ends with a teaser after a waiting keep_teaching (gpt-6-luna, l1 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => [
        said("A compiler is a translator."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } },
        said("Next: the deck explains what languages compilers translate between."), done,
      ]);
      await speak();
      await waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(2));
      expect(prompts[1]).toBe(KEPT);
    });

    it("tells a closing question from a teaser, quotes and brackets included", () => {
      expect(askedTheLearner("Which one runs faster?")).toBe(true);
      expect(askedTheLearner("Ask yourself: \"which one runs faster?\"  ")).toBe(true);
      expect(askedTheLearner("(Can you see why?)")).toBe(true);
      expect(askedTheLearner("Next: why the target is faster.")).toBe(false);
      expect(askedTheLearner("Why? Because the target is machine code.")).toBe(false);
      expect(askedTheLearner("")).toBe(false);
    });

    it("tells a reply that ends on a promise to go on from one that ends the talk (gpt-6-luna, l7 eval)", () => {
      expect(promisedToGoOn("This deck introduces compilers. I'll start at the beginning.")).toBe(true);
      expect(promisedToGoOn("Good question. Let’s look at the first slide.")).toBe(true);
      expect(promisedToGoOn("Now we'll walk through the parser.")).toBe(true);
      expect(promisedToGoOn("Let me know if you have questions.")).toBe(false);
      expect(promisedToGoOn("I'll be happy to help with anything else.")).toBe(false);
      expect(promisedToGoOn("Shall we start with the first slide?")).toBe(false);
      expect(promisedToGoOn("I'll start at the beginning. A compiler is a translator.")).toBe(false);
      expect(promisedToGoOn("")).toBe(false);
    });

    describe("nextLessonStep (phase 8 decision 13)", () => {
      const reply = (facts: Partial<LessonReplyFacts>): LessonReplyFacts => ({
        keptGoing: true, taught: true, keepGoing: false, endRequested: false, replyEnded: false, text: "The parser reads tokens.",
        textAfterKeepTeaching: "", lessonOpen: true, deckDone: false, stalledTurns: 0, keptGoingTurns: 0, limit: 12, ...facts,
      });
      it("goes on after a reply that ended at keep_teaching", () => {
        expect(nextLessonStep(reply({ keepGoing: true, taught: false, keptGoing: false }))).toEqual({ next: "go-on", stalled: false, endedOnStatement: false });
      });
      it("waits for the learner when the words after keep_teaching ask them something", () => {
        expect(nextLessonStep(reply({ keepGoing: true, textAfterKeepTeaching: "Which runs faster?" }))).toEqual({ next: "wait-for-answer" });
      });
      it("goes on after a lesson reply that taught and ended on a statement", () => {
        expect(nextLessonStep(reply({}))).toEqual({ next: "go-on", stalled: false, endedOnStatement: true });
      });
      it("stops on a question, on the deck's last page, after end_session, and on an empty reply", () => {
        expect(nextLessonStep(reply({ text: "Which runs faster?" }))).toEqual({ next: "none" });
        expect(nextLessonStep(reply({ deckDone: true }))).toEqual({ next: "none" });
        expect(nextLessonStep(reply({ endRequested: true }))).toEqual({ next: "none" });
        expect(nextLessonStep(reply({ text: "  " }))).toEqual({ next: "none" });
      });
      it("tells a talk-only lesson reply to move on once, then stops", () => {
        expect(nextLessonStep(reply({ taught: false }))).toEqual({ next: "go-on", stalled: true, endedOnStatement: false });
        expect(nextLessonStep(reply({ taught: false, stalledTurns: 1 }))).toEqual({ next: "none" });
      });
      it("waits when the reply hands the lead to the learner, after keep_teaching or not (owner's screencast, 2026-12-12)", () => {
        const question = "So who gets bread first? Tell me your answer and the reason.";
        expect(nextLessonStep(reply({ text: question }))).toEqual({ next: "none" });
        expect(handedOverToTheLearner("Tell me your answer. The answer is Ama.")).toBe(false);
        const handOver = "Credit is the right side. Take your time with this. Tell me when you want the next step.";
        expect(nextLessonStep(reply({ text: handOver }))).toEqual({ next: "none" });
        expect(nextLessonStep(reply({ keepGoing: true, text: handOver, textAfterKeepTeaching: "Tell me when you want the next part." }))).toEqual({ next: "wait-for-answer" });
      });
      it("hears a hand-over in the last two sentences only, not a passing 'when you're ready' earlier on", () => {
        for (const said of ["Let me know when you want to continue.", "I'll wait for you to say continue.", "Whenever you're ready, we'll do the next section.", "Say next when you want the next one…", "Take your time. That is section one done."]) {
          expect(handedOverToTheLearner(said)).toBe(true);
        }
        for (const said of ["When you're ready to pay, the till adds a debit. Then the cash account grows. The parser reads tokens.", "The tell-tale sign is a debit on the left.", "Next we look at credits.", ""]) {
          expect(handedOverToTheLearner(said)).toBe(false);
        }
      });
      it("holds at the limit of turns in a row", () => {
        expect(nextLessonStep(reply({ keepGoing: true, keptGoingTurns: 12 }))).toEqual({ next: "limit" });
      });
    });

    const deck: WorkstationRecord = { id: "ws-1", name: "Computing", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "a".repeat(64), pageCount: 3,
      currentPage: 1, active: true, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z" };
    const boxOnBoard = { event: "tool", data: { type: "set_canvas", canvas: { grid: { columns: 2, rows: 1 }, elements: [] } } };

    /** The learner's turn waits on keep_teaching; every lesson turn after it answers with `keptReply`. */
    const lessonThen = (keptReply: Array<{ event: string; data: unknown }>) => (prompt: string) => prompt === KEPT
      ? keptReply
      : [said("A compiler is a translator."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } }, done];

    it("goes on when a lesson turn ends on a statement without keep_teaching (gpt-6-luna, l2 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([boxOnBoard, said("The deck continues with the next slide."), done]));
      await speak();
      await waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(3), { timeout: 5_000 });
      expect(prompts.slice(1, 3)).toEqual([KEPT, KEPT]);
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: a lesson turn ended without keep_teaching, so the lesson goes on", expect.anything());
    });

    it("goes on when a lesson turn only plays a box's next scene and ends without keep_teaching (haiku, r6 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([{ event: "tool", data: { type: "control_element", id: "pipeline", command: { name: "scene", args: 2 } } },
        said("The parser checks the tokens against the grammar."), done]));
      await speak();
      await waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(3), { timeout: 5_000 });
    });

    it("stops when a lesson turn only talks and ends without keep_teaching, so a closing turn never loops", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([said("There is nothing left to teach in this deck."), done]));
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(2);
    });

    it("tells a talk-only lesson turn mid-deck to move on once, then waits for the learner (gpt-6-luna, l6 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(
        (prompt) => prompt === KEPT || prompt === STALLED_LESSON_PROMPT
          ? [said("The compiler's target language is machine language."), done]
          : [said("A compiler is a translator."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } }, done],
        vi.fn(), false, deck);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(3);
      }, { timeout: 5_000 });
      expect(prompts.slice(1)).toEqual([KEPT, STALLED_LESSON_PROMPT]);
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(3);
    });

    it("starts the lesson once when the learner's turn only promised to start it (gpt-6-luna, l7 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice((prompt) => prompt === STALLED_LESSON_PROMPT
        ? [said("Still nothing new to show."), done]
        : [said("This deck introduces compilers. I'll start at the beginning."), done], vi.fn(), false, deck);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      }, { timeout: 5_000 });
      expect(prompts[1]).toBe(STALLED_LESSON_PROMPT);
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(2);
    });

    it("waits for the learner when a lesson turn ends on a question without keep_teaching", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([said("Which runs faster, the source or the target?"), done]));
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(2);
    });

    it("goes on when the learner's turn teaches the open deck and ends without keep_teaching (gpt-6-luna, l3 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice((prompt) => prompt === KEPT
        ? [said("Which runs faster, the source or the target?"), done]
        : [said("A compiler is a translator."), boxOnBoard, said("Next, we'll see what the deck says about compilers."), done], vi.fn(), false, deck);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      }, { timeout: 5_000 });
      expect(prompts[1]).toBe(KEPT);
    });

    it("does not start a lesson after a chat reply, or after a board change with no document open", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const chat = await startVoice(() => [said("Hello, good to hear you."), done], vi.fn(), false, deck);
      await chat.speak();
      await waitFor(() => expect(chat.prompts).toHaveLength(1));
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(chat.prompts).toHaveLength(1);
      cleanup();
      const noDeck = await startVoice(() => [said("Here is a picture of it."), boxOnBoard, said("That is the whole idea."), done]);
      await noDeck.speak();
      await waitFor(() => expect(noDeck.prompts).toHaveLength(1));
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(noDeck.prompts).toHaveLength(1);
    });

    it("stops when a lesson turn ends on a statement on the deck's last page", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([{ event: "tool", data: { type: "show_page", page: 3 } },
        said("That was the last slide of the deck."), done]), vi.fn(), false, deck);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(2);
    });

    it("waits for the learner when the reply ends on a question after a waiting keep_teaching", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => [
        said("A compiler is a translator."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } },
        said("Which do you think runs faster, the source or the target?"), done,
      ]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(1));
      await waitFor(() => expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: the reply ended on a question, so the lesson waits for the learner", expect.anything()));
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(1);
    });

    it("still goes on by itself when the reply ends at a waiting keep_teaching", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => [said("Slide one."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } }, done]);
      await speak();
      await waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(2));
      expect(prompts[1]).toBe(KEPT);
    });

    it("stops the chained lesson when the learner speaks while the voice is still talking (phase 8 decision 12)", async () => {
      const { prompts, speak } = await startVoice((prompt) => prompt === KEPT
        ? [{ event: "hang", data: {} }]
        : prompts.length === 1 ? [said("Here is the next slide."), tool("keep_teaching"), done] : [said("Sure."), done], undefined, true);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(2));
      expect(prompts[1]).toBe(KEPT);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(3));
      expect(prompts[2]).toContain("Teach me the deck");
      await new Promise((resolve) => setTimeout(resolve, KEEP_TEACHING_PAUSE_MS * 3));
      expect(prompts).toHaveLength(3);
    });

    it("lets the learner take the turn while the next lesson turn is still thinking, so the pause between turns stays a breath (phase 8 P6)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      expect(KEEP_TEACHING_PAUSE_MS).toBeLessThanOrEqual(300);
      const { prompts, speak } = await startVoice((prompt) => prompt === KEPT
        ? [{ event: "hang", data: {} }]
        : prompts.length === 1 ? [said("Here is the next slide."), tool("keep_teaching"), done] : [said("Sure."), done]);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      expect(prompts[1]).toBe(KEPT);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(3));
      expect(prompts[2]).toContain("Teach me the deck");
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 5); });
      expect(prompts).toHaveLength(3);
    });
  });
});
