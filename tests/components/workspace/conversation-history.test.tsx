// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ConversationHistory } from "@/components/workspace/conversation-history";

afterEach(() => localStorage.clear());

describe("ConversationHistory", () => {
  it("shows earlier turns with their screen blocks above the live reply", () => {
    render(<ConversationHistory history={[{ userText: "Show code", assistantText: "Here it is.\n```js\nlet a = 1;\n```" }]}>
      <p>live reply</p>
    </ConversationHistory>);
    expect(screen.getByText("Show code")).toBeTruthy();
    expect(screen.getByText("let a = 1;")).toBeTruthy();
    expect(screen.getByText("live reply")).toBeTruthy();
  });

  it("never scrolls by itself as new words arrive (owner, 2026-12-11)", () => {
    const view = (words: string) => <ConversationHistory history={[]}><p>{words}</p></ConversationHistory>;
    const { rerender } = render(view("one"));
    const region = screen.getByRole("region", { name: "Conversation" });
    Object.defineProperty(region, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(region, "clientHeight", { configurable: true, value: 200 });
    region.scrollTop = 120;
    rerender(view("one two three"));
    expect(region.scrollTop).toBe(120);
  });

  it("offers newer words below while the learner reads further up, and goes there when pressed", () => {
    render(<ConversationHistory history={[]}><p>live</p></ConversationHistory>);
    const region = screen.getByRole("region", { name: "Conversation" });
    Object.defineProperty(region, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(region, "clientHeight", { configurable: true, value: 200 });
    region.scrollTop = 0;
    fireEvent.scroll(region);
    fireEvent.click(screen.getByRole("button", { name: "Newer words below" }));
    expect(region.scrollTop).toBe(1000);
    expect(screen.queryByRole("button", { name: "Newer words below" })).toBeNull();
  });
});
