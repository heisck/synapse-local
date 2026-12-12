// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CaptionCard } from "@/components/workspace/caption-card";

const said = (count: number) => Array.from({ length: count }, (_, index) => `word${index}${index % 8 === 7 ? "." : ""}`);

describe("CaptionCard", () => {
  it("marks the spoken word and the words around it", () => {
    const { container } = render(<CaptionCard text="One two three" words={["One", "two", "three"]} current={1} history={[]} />);
    expect(container.querySelector('[data-word="0"]')?.getAttribute("data-state")).toBe("said");
    expect(container.querySelector('[data-word="1"]')?.getAttribute("data-state")).toBe("saying");
    expect(container.querySelector('[data-word="2"]')?.getAttribute("data-state")).toBe("ahead");
  });

  it("shows only the sentence being said and the one before it, but gives screen readers every word", () => {
    const words = said(40);
    const { container } = render(<CaptionCard text={words.join(" ")} words={words} current={33} history={[]} />);
    const shownWords = Array.from(container.querySelectorAll("[data-word]")).map((node) => Number(node.getAttribute("data-word")));
    expect(shownWords[0]).toBe(24);
    expect(shownWords.at(-1)).toBe(39);
    expect(container.querySelector("p.sr-only")?.textContent).toBe(words.join(" "));
  });

  it("shows the whole reply as plain text before the voice starts", () => {
    render(<CaptionCard text="Hello learner." words={[]} current={null} history={[]} />);
    expect(screen.getByTestId("reply-words").textContent).toContain("Hello learner.");
    expect(screen.getByTestId("reply-words").getAttribute("data-following")).toBe("false");
  });

  it("puts what the learner said above the reply, or says it is listening", () => {
    const { rerender } = render(<CaptionCard text="" words={[]} current={null} userText="what is a lexer" history={[]} />);
    expect(screen.getByText("what is a lexer").hasAttribute("data-learner-words")).toBe(true);
    rerender(<CaptionCard text="" words={[]} current={null} listening history={[]} />);
    expect(screen.getByText("Listening to you…")).toBeTruthy();
  });

  it("shows the learner's words live under the Transcript button, then folds them once the reply starts (owner, 2026-12-12)", () => {
    const { container, rerender } = render(<CaptionCard text="" words={[]} current={null} listening hearing="what is a lex" history={[]} />);
    const button = screen.getByRole("button", { name: "Transcript" });
    const live = screen.getByText("what is a lex");
    expect(live.hasAttribute("data-live")).toBe(true);
    // The button comes first, then the live words: nothing sits to the right of them.
    expect(button.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText("Listening to you…")).toBeNull();
    // The card sizes itself by the live words while there is no reply.
    expect(container.querySelector("[data-caption-words]")?.textContent).toBe("what is a lex");

    rerender(<CaptionCard text="A lexer splits text." words={[]} current={null} userText="what is a lexer" history={[]} />);
    expect(screen.queryByText("what is a lexer")).toBeNull();
    expect(screen.getByText("A lexer splits text.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Transcript" }));
    expect(screen.getByText("what is a lexer")).toBeTruthy();
  });

  it("reads out the learner's settled words, not every live guess (review, 2026-12-12)", () => {
    const { rerender } = render(<CaptionCard text="" words={[]} current={null} hearing="what is" history={[]} />);
    expect(screen.getByText("what is").getAttribute("aria-live")).toBe("off");
    rerender(<CaptionCard text="" words={[]} current={null} userText="what is a lexer" history={[]} />);
    expect(screen.getByText("what is a lexer").getAttribute("aria-live")).toBe("polite");
  });

  it("opens earlier turns only when asked, and has no transcript button with none", () => {
    const { rerender } = render(<CaptionCard text="Now" words={[]} current={null} history={[]} />);
    expect(screen.queryByRole("button", { name: /transcript/i })).toBeNull();
    rerender(<CaptionCard text="Now" words={[]} current={null} history={[{ userText: "earlier question", assistantText: "earlier answer" }]} />);
    expect(screen.queryByText("earlier question")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /transcript/i }));
    expect(screen.getByText("earlier question")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(screen.queryByText("earlier question")).toBeNull();
  });
});
