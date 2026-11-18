// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationHistory, readLocalTurns } from "@/components/workspace/conversation-history";

afterEach(() => localStorage.clear());

describe("readLocalTurns", () => {
  it("returns saved turns and drops malformed entries", () => {
    localStorage.setItem("h", JSON.stringify([{ userText: "Hi", assistantText: "Hello" }, { userText: 3 }, null]));
    expect(readLocalTurns("h")).toEqual([{ userText: "Hi", assistantText: "Hello" }]);
  });

  it("returns no turns and warns for corrupt storage", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem("h", "{corrupt");
    expect(readLocalTurns("h")).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});

describe("ConversationHistory", () => {
  it("shows earlier turns with their screen blocks above the live reply", () => {
    render(<ConversationHistory history={[{ userText: "Show code", assistantText: "Here it is.\n```js\nlet a = 1;\n```" }]} live="">
      <p>live reply</p>
    </ConversationHistory>);
    expect(screen.getByText("Show code")).toBeTruthy();
    expect(screen.getByText("let a = 1;")).toBeTruthy();
    expect(screen.getByText("live reply")).toBeTruthy();
  });

  it("keeps the word being spoken centred instead of jumping to the end of a long reply", () => {
    const view = (live: string) => <ConversationHistory history={[]} live={live}><span data-state="saying">word</span></ConversationHistory>;
    const { rerender } = render(view("1:4"));
    const region = screen.getByRole("region", { name: "Conversation" });
    Object.defineProperty(region, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(region, "clientHeight", { configurable: true, value: 200 });
    region.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    screen.getByText("word").getBoundingClientRect = () => ({ top: 400 }) as DOMRect;
    region.scrollTop = 0;
    rerender(view("1:5"));
    expect(region.scrollTop).toBe(300);
    fireEvent.scroll(region); // our own scroll must not count as the user leaving live
    expect(screen.queryByRole("button", { name: "Back to live" })).toBeNull();
  });

  it("offers Back to live after scrolling away and returns to the latest reply when pressed", () => {
    render(<ConversationHistory history={[]} live="streaming"><p>live</p></ConversationHistory>);
    const region = screen.getByRole("region", { name: "Conversation" });
    Object.defineProperty(region, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(region, "clientHeight", { configurable: true, value: 200 });
    region.scrollTop = 0;
    fireEvent.scroll(region);
    fireEvent.click(screen.getByRole("button", { name: "Back to live" }));
    expect(screen.queryByRole("button", { name: "Back to live" })).toBeNull();
    expect(region.scrollTop).toBe(800);
  });
});
