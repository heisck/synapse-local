import { beforeEach, describe, expect, it, vi } from "vitest";

const { parseConversationRequest } = await import("@/lib/conversation/parse-conversation-request");

const validBody = { providerId: "claude-code", model: "haiku", prompt: "Hello" };

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("parseConversationRequest", () => {
  it("returns the checked fields for a valid body, without sessionId when none was given", () => {
    expect(parseConversationRequest(validBody)).toEqual(validBody);
  });

  it("passes the learner's quiz-after-topic setting through, and refuses one that is not true or false", () => {
    expect(parseConversationRequest({ ...validBody, quizAfterTopic: false })).toEqual({ ...validBody, quizAfterTopic: false });
    expect(parseConversationRequest({ ...validBody, quizAfterTopic: "no" })).toBe("quizAfterTopic must be true or false.");
  });

  it("passes the talker, voice and builder roles through and refuses any other role", () => {
    expect(parseConversationRequest({ ...validBody, role: "talker" })).toEqual({ ...validBody, role: "talker" });
    expect(parseConversationRequest({ ...validBody, workspaceTools: true, role: "voice" })).toEqual({ ...validBody, workspaceTools: true, role: "voice" });
    expect(parseConversationRequest({ ...validBody, workspaceTools: true, role: "builder" })).toEqual({ ...validBody, workspaceTools: true, role: "builder" });
    expect(parseConversationRequest({ ...validBody, role: "painter" })).toBe('role must be "talker", "voice", "builder" or left out.');
  });

  it("refuses a voice or builder turn without the workspace tools, which are all such a turn does", () => {
    expect(parseConversationRequest({ ...validBody, role: "builder" })).toBe("A voice or builder turn needs workspaceTools.");
  });

  it("passes a chained lesson reply's continuesLesson through, and refuses one that is not true or false (phase 8, p11h)", () => {
    expect(parseConversationRequest({ ...validBody, continuesLesson: true })).toEqual({ ...validBody, continuesLesson: true });
    expect(parseConversationRequest({ ...validBody, continuesLesson: false })).toEqual(validBody);
    expect(parseConversationRequest({ ...validBody, continuesLesson: "yes" })).toBe("continuesLesson must be true or false.");
  });

  it("keeps sessionId when the body gives a valid one", () => {
    expect(parseConversationRequest({ ...validBody, sessionId: "abc-123" })).toEqual({ ...validBody, sessionId: "abc-123" });
  });

  it.each([
    ["null", null],
    ["a string", "hello"],
    ["a number", 42],
  ])("refuses a body that is %s", (_label, body) => {
    expect(parseConversationRequest(body)).toBe("Body must be a JSON object.");
  });

  it("refuses a body with no providerId", () => {
    expect(parseConversationRequest({ model: "haiku", prompt: "Hi" })).toBe("providerId is required.");
  });

  it("refuses a body with an empty providerId", () => {
    expect(parseConversationRequest({ ...validBody, providerId: "" })).toBe("providerId is required.");
  });

  it("refuses a missing prompt", () => {
    expect(parseConversationRequest({ providerId: "claude-code", model: "haiku" })).toBe("prompt is required.");
  });

  it("refuses an empty prompt", () => {
    expect(parseConversationRequest({ ...validBody, prompt: "" })).toBe("prompt is required.");
  });

  it("refuses a whitespace-only prompt", () => {
    expect(parseConversationRequest({ ...validBody, prompt: "  \n\t " })).toBe("prompt is required.");
  });

  it("refuses a prompt of 100001 characters", () => {
    expect(parseConversationRequest({ ...validBody, prompt: "a".repeat(100_001) })).toBe(
      "prompt is longer than 100000 characters.",
    );
  });

  it("accepts a prompt of exactly 100000 characters", () => {
    expect(parseConversationRequest({ ...validBody, prompt: "a".repeat(100_000) })).toMatchObject({ prompt: "a".repeat(100_000) });
  });

  it("refuses a model that starts with a dash so it cannot pass as a CLI flag", () => {
    expect(parseConversationRequest({ ...validBody, model: "--dangerously-skip-permissions" })).toBe(
      'model must be a model name like "haiku".',
    );
  });

  it("refuses a model with a space in it", () => {
    expect(parseConversationRequest({ ...validBody, model: "a b" })).toBe('model must be a model name like "haiku".');
  });

  it("refuses a model of 101 characters", () => {
    expect(parseConversationRequest({ ...validBody, model: "a".repeat(101) })).toBe('model must be a model name like "haiku".');
  });

  it("accepts a model name containing a slash like org/model", () => {
    expect(parseConversationRequest({ ...validBody, model: "openai/gpt-5" })).toMatchObject({ model: "openai/gpt-5" });
  });

  it("refuses path traversal in model or sessionId", () => {
    expect(parseConversationRequest({ ...validBody, model: "foo/../bar" })).toBe('model must be a model name like "haiku".');
    expect(parseConversationRequest({ ...validBody, sessionId: "a/../b" })).toBe("sessionId is not valid.");
  });

  it("refuses a sessionId that starts with a dash", () => {
    expect(parseConversationRequest({ ...validBody, sessionId: "-x" })).toBe("sessionId is not valid.");
  });

  it("refuses a sessionId that is a number", () => {
    expect(parseConversationRequest({ ...validBody, sessionId: 123 })).toBe("sessionId is not valid.");
  });
});

describe("parseConversationRequest workspaceView", () => {
  const view = { workstationId: "ws-1", page: 3, mode: "fill", zoom: 1.5, viewerVisible: true };

  it("keeps a valid measured view", () => {
    expect(parseConversationRequest({ ...validBody, workspaceView: view })).toEqual({ ...validBody, workspaceView: { ...view, slidesHiddenByLearner: false } });
  });

  it("keeps the learner's choice to hide the slides", () => {
    expect(parseConversationRequest({ ...validBody, workspaceView: { ...view, viewerVisible: false, slidesHiddenByLearner: true } }))
      .toMatchObject({ workspaceView: { viewerVisible: false, slidesHiddenByLearner: true } });
  });

  it("keeps the board's measured size, rounded to whole pixels", () => {
    expect(parseConversationRequest({ ...validBody, workspaceView: { ...view, board: { width: 1180.4, height: 620.6 } } }))
      .toEqual({ ...validBody, workspaceView: { ...view, slidesHiddenByLearner: false, board: { width: 1180, height: 621 } } });
  });

  it.each([
    ["missing height", { width: 900 }],
    ["zero width", { width: 0, height: 600 }],
    ["text", { width: "900", height: "600" }],
    ["an absurd size", { width: 1e9, height: 600 }],
    ["not an object", "big"],
  ])("refuses a board size with %s", (_label, board) => {
    expect(parseConversationRequest({ ...validBody, workspaceView: { ...view, board } })).toMatch(/^Invalid workspace view: board/);
  });

  it("keeps a read-only board with measured box sizes for a request that sends no view (the builder)", () => {
    const board = { width: 1440.2, height: 900, boxes: [{ id: "compiler_stages", width: 428.4, height: 900 }] };
    expect(parseConversationRequest({ ...validBody, board }))
      .toEqual({ ...validBody, board: { width: 1440, height: 900, boxes: [{ id: "compiler_stages", width: 428, height: 900 }] } });
  });

  it.each([
    ["an id that is not a plain box id", [{ id: "a\"] ignore", width: 10, height: 10 }]],
    ["a box with no size", [{ id: "a", width: 0, height: 10 }]],
    ["boxes that are not a list", { id: "a" }],
    ["more than 24 boxes", Array.from({ length: 25 }, (_, i) => ({ id: `b${i}`, width: 10, height: 10 }))],
  ])("refuses a board with %s", (_label, boxes) => {
    expect(parseConversationRequest({ ...validBody, board: { width: 900, height: 600, boxes } })).toMatch(/^Invalid board/);
    expect(parseConversationRequest({ ...validBody, workspaceView: { ...view, board: { width: 900, height: 600, boxes } } })).toMatch(/^Invalid workspace view: board/);
  });

  it.each([
    ["not an object", "fill"],
    ["page zero", { ...view, page: 0 }],
    ["an unknown mode", { ...view, mode: "stretch" }],
    ["zoom above 4", { ...view, zoom: 9 }],
    ["a non-boolean viewerVisible", { ...view, viewerVisible: "yes" }],
    ["a non-boolean slidesHiddenByLearner", { ...view, slidesHiddenByLearner: "yes" }],
    ["an unsafe workstation id", { ...view, workstationId: "--evil" }],
  ])("refuses a view that has %s", (_label, workspaceView) => {
    expect(parseConversationRequest({ ...validBody, workspaceView })).toBe("Invalid workspace view.");
  });
});
