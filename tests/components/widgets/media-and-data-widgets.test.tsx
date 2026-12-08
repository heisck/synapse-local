// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TellTutorContext } from "@/components/widgets/tell-tutor-context";
import { IMAGE_RETRY_MS, ImageWidget, QuizWidget, VideoWidget } from "@/components/widgets/media-and-data-widgets";
import { InlineText } from "@/components/workspace/teaching-blocks";

const QUESTIONS = [
  { question: "Which end of a stack do you pop from?", options: ["Bottom", "Top"], answer: 1, explanation: "Last in, first out." },
  { question: "What does push do?", options: ["Adds on top", "Removes the top"], answer: 0 },
];

describe("QuizWidget", () => {
  it("gives instant feedback, then tells the tutor the score and what was missed", () => {
    const tell = vi.fn();
    render(<TellTutorContext.Provider value={tell}><QuizWidget title="Stacks" questions={QUESTIONS} /></TellTutorContext.Provider>);
    fireEvent.click(screen.getByRole("button", { name: "Bottom" }));
    expect(screen.getByRole("status").textContent).toContain("Not quite. Last in, first out.");
    expect((screen.getByRole("button", { name: "Top" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next question" }));
    fireEvent.click(screen.getByRole("button", { name: "Adds on top" }));
    expect(screen.getByRole("status").textContent).toContain("Correct.");
    fireEvent.click(screen.getByRole("button", { name: "See score" }));
    expect(screen.getByText("1 / 2")).toBeTruthy();
    expect(tell).toHaveBeenCalledTimes(1);
    expect(tell.mock.calls[0][0]).toBe('I finished the quiz "Stacks": 1 of 2 right. Missed: "Which end of a stack do you pop from?" (chose "Bottom", answer "Top").');
  });

  it("starts over on Try again without telling the tutor again", () => {
    const tell = vi.fn();
    render(<TellTutorContext.Provider value={tell}><QuizWidget questions={[QUESTIONS[1]]} /></TellTutorContext.Provider>);
    fireEvent.click(screen.getByRole("button", { name: "Adds on top" }));
    fireEvent.click(screen.getByRole("button", { name: "See score" }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText(/Question 1 of 1/)).toBeTruthy();
    expect(tell).toHaveBeenCalledTimes(1);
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
