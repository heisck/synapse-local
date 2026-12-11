// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TellTutorContext } from "@/components/widgets/tell-tutor-context";
import { IMAGE_RETRY_MS, ImageWidget, QUIZ_RIGHT_ADVANCE_MS, QUIZ_WRONG_ADVANCE_MS, QuizWidget, VideoWidget } from "@/components/widgets/media-and-data-widgets";
import { InlineText } from "@/components/workspace/teaching-blocks";

const QUESTIONS = [
  { question: "Which end of a stack do you pop from?", options: ["Bottom", "Top"], answer: 1, explanation: "Last in, first out." },
  { question: "What does push do?", options: ["Adds on top", "Removes the top"], answer: 0 },
];

describe("QuizWidget", () => {
  const renderQuiz = (questions = QUESTIONS, tell = vi.fn()) => {
    render(<TellTutorContext.Provider value={tell}><QuizWidget title="Stacks" questions={questions} /></TellTutorContext.Provider>);
    return tell;
  };

  it("explains a wrong answer, moves on by itself after the countdown, and has no Next or See score button", () => {
    vi.useFakeTimers();
    try {
      const tell = renderQuiz();
      fireEvent.click(screen.getByRole("button", { name: "Bottom" }));
      expect(screen.getByRole("status").textContent).toContain("Not quite. Last in, first out.");
      expect((screen.getByRole("button", { name: "Top" }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.queryByRole("button", { name: /Next question|See score/ })).toBeNull();
      act(() => { vi.advanceTimersByTime(QUIZ_WRONG_ADVANCE_MS - 1); });
      expect(screen.getByText(/Question 1 of 2/)).toBeTruthy();
      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.getByText(/Question 2 of 2/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Adds on top" }));
      expect(screen.getByRole("status").textContent).toContain("Correct.");
      act(() => { vi.advanceTimersByTime(QUIZ_RIGHT_ADVANCE_MS); });
      expect(screen.getByText("1 / 2")).toBeTruthy();
      expect(tell).toHaveBeenCalledTimes(1);
      expect(tell.mock.calls[0][0]).toBe('I finished the quiz "Stacks": 1 of 2 right. Missed: "Which end of a stack do you pop from?" (chose "Bottom", answer "Top").');
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips the countdown when the feedback is clicked, and does not skip a right answer twice", () => {
    vi.useFakeTimers();
    try {
      renderQuiz();
      fireEvent.click(screen.getByRole("button", { name: "Bottom" }));
      fireEvent.click(screen.getByRole("status"));
      expect(screen.getByText(/Question 2 of 2/)).toBeTruthy();
      act(() => { vi.advanceTimersByTime(QUIZ_WRONG_ADVANCE_MS); });
      expect(screen.getByText(/Question 2 of 2/)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a trophy only for a perfect score, and tells the tutor it is on screen (phase 8 decision 12)", () => {
    vi.useFakeTimers();
    try {
      const tell = renderQuiz([QUESTIONS[1]]);
      fireEvent.click(screen.getByRole("button", { name: "Adds on top" }));
      act(() => { vi.advanceTimersByTime(QUIZ_RIGHT_ADVANCE_MS); });
      expect(document.querySelector("[data-quiz-trophy]")).toBeTruthy();
      expect(screen.getByText("Every answer right. Trophy earned.")).toBeTruthy();
      expect(tell).toHaveBeenCalledTimes(1);
      expect(tell.mock.calls[0][0]).toBe('I finished the quiz "Stacks": 1 of 1 right. All right: the box shows a trophy.');
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(document.querySelector("[data-quiz-trophy]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows no trophy when an answer was missed", () => {
    vi.useFakeTimers();
    try {
      renderQuiz([QUESTIONS[0]]);
      fireEvent.click(screen.getByRole("button", { name: "Bottom" }));
      act(() => { vi.advanceTimersByTime(QUIZ_WRONG_ADVANCE_MS); });
      expect(screen.getByText("0 / 1")).toBeTruthy();
      expect(document.querySelector("[data-quiz-trophy]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts over on Try again without telling the tutor again", () => {
    vi.useFakeTimers();
    try {
      const tell = renderQuiz([QUESTIONS[1]]);
      fireEvent.click(screen.getByRole("button", { name: "Adds on top" }));
      act(() => { vi.advanceTimersByTime(QUIZ_RIGHT_ADVANCE_MS); });
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(screen.getByText(/Question 1 of 1/)).toBeTruthy();
      expect(tell).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ImageWidget", () => {
  it("loads with no referrer and shows the cause in the box when the picture fails", () => {
    const { container } = render(<ImageWidget url="https://upload.wikimedia.org/dead.jpg" alt="A heart" credit="Wikimedia" source="https://commons.wikimedia.org/wiki/File:Heart.jpg" />);
    const img = screen.getByRole("img", { name: "A heart" });
    expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(screen.getByRole("link", { name: "Wikimedia" }).getAttribute("rel")).toBe("noopener noreferrer");
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      fireEvent.error(img);
      // The first failure only waits and retries: hosts briefly refuse bursts of requests.
      expect(container.querySelector("[data-media-error]")).toBeNull();
      expect(container.querySelector("[data-media-retrying]")).not.toBeNull();
      act(() => { vi.advanceTimersByTime(IMAGE_RETRY_MS); });
      fireEvent.error(screen.getByRole("img", { name: "A heart" }));
      expect(container.querySelector("[data-media-error]")?.getAttribute("data-media-error")).toBe("Image could not load: https://upload.wikimedia.org/dead.jpg");
    } finally { vi.useRealTimers(); }
  });

  it("shows the picture when the retry succeeds", () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { container } = render(<ImageWidget url="https://upload.wikimedia.org/busy.jpg" alt="Busy host" />);
      fireEvent.error(screen.getByRole("img", { name: "Busy host" }));
      act(() => { vi.advanceTimersByTime(IMAGE_RETRY_MS); });
      fireEvent.load(screen.getByRole("img", { name: "Busy host" }));
      expect(container.querySelector("[data-media-error]")).toBeNull();
      expect(screen.getByRole("img", { name: "Busy host" })).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });
});

describe("ImageWidget marks", () => {
  const marks = [{ x: 30, y: 40, label: "Left atrium" }, { x: 70, y: 70, label: "Right ventricle" }];
  /** jsdom has no layout: give every img a 400x400 frame showing an 800x400 picture, so contain letterboxes it. */
  function withPictureSize() {
    const sizes = { clientWidth: 400, clientHeight: 400, naturalWidth: 800, naturalHeight: 400, offsetLeft: 0, offsetTop: 0 };
    const restore = Object.entries(sizes).map(([key, value]) => vi.spyOn(HTMLImageElement.prototype, key as "clientWidth", "get").mockReturnValue(value));
    return () => restore.forEach((spy) => spy.mockRestore());
  }

  it("pins numbered marks onto the drawn picture, not its letterbox, with a key", () => {
    const restore = withPictureSize();
    try {
      const { container } = render(<ImageWidget url="https://upload.wikimedia.org/heart.svg" alt="Heart" marks={marks} />);
      const layer = container.querySelector<HTMLElement>("[data-picture-marks]")!;
      expect(layer.style).toMatchObject({ left: "0px", top: "0px", width: "400px", height: "400px" });
      const pins = [...container.querySelectorAll<HTMLElement>("[data-mark]")];
      expect(pins.map((pin) => [pin.textContent, pin.style.left, pin.style.top])).toEqual([["1", "120px", "180px"], ["2", "280px", "240px"]]);
      expect([...container.querySelectorAll("[data-mark-key] li")].map((item) => item.textContent)).toEqual(["1Left atrium", "2Right ventricle"]);
    } finally {
      restore();
    }
  });

  it("shows the highlighted mark's label on the picture and stresses it in the key", () => {
    const restore = withPictureSize();
    try {
      const { container } = render(<ImageWidget url="https://upload.wikimedia.org/heart.svg" alt="Heart" marks={marks} highlight={1} />);
      expect(container.querySelector("[data-mark='1']")!.textContent).toBe("2Right ventricle");
      expect(container.querySelector("[data-mark='0']")!.textContent).toBe("1");
      expect(container.querySelectorAll("[data-mark-key] li")[1].className).toContain("font-semibold");
    } finally {
      restore();
    }
  });

  it("draws no pins until the picture has a size, and none without marks", () => {
    const { container } = render(<ImageWidget url="https://upload.wikimedia.org/heart.svg" alt="Heart" marks={marks} />);
    expect(container.querySelector("[data-picture-marks]")).toBeNull();
    expect(container.querySelectorAll("[data-mark-key] li")).toHaveLength(2);
    const plain = render(<ImageWidget url="https://upload.wikimedia.org/heart.svg" alt="Heart" />);
    expect(plain.container.querySelector("[data-mark-key]")).toBeNull();
  });
});

describe("VideoWidget", () => {
  it("embeds YouTube from the no-cookie domain inside a sandbox", () => {
    const { container } = render(<VideoWidget url="https://www.youtube.com/watch?v=dQw4w9WgXcQ" start={30} />);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&start=30");
    expect(frame.getAttribute("sandbox")).toContain("allow-scripts");
  });

  it("refuses a link that is not a video, even if it reached the screen", () => {
    const { container } = render(<VideoWidget url="https://example.com/page" />);
    expect(container.querySelector("[data-media-error]")).toBeTruthy();
    expect(container.querySelector("iframe, video")).toBeNull();
  });
});

describe("InlineText links", () => {
  it("opens web links in a new tab and leaves other schemes as plain text", () => {
    render(<p><InlineText text="See [the source](https://en.wikipedia.org/wiki/Stack) or [this](javascript:alert(1))." /></p>);
    const link = screen.getByRole("link", { name: "the source" });
    expect(link.getAttribute("href")).toBe("https://en.wikipedia.org/wiki/Stack");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.queryByRole("link", { name: "this" })).toBeNull();
  });
});
