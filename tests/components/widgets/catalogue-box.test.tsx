// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Spec } from "@json-render/core";
import { CatalogueBox } from "@/components/widgets/catalogue-box";
import { checkWidgetSpec } from "@/lib/widgets/check-widget-spec";
import { describeLiveWidget } from "@/lib/widgets/live-widgets";
import { STACK_SPEC } from "../../lib/widgets/widget-spec-fixtures";

const checked = (raw: unknown) => {
  const result = checkWidgetSpec(raw);
  if (!result.ok) throw new Error(result.error);
  return result.spec as Spec;
};
const cells = (container: HTMLElement) => Array.from(container.querySelectorAll("[data-index]"), (cell) => cell.textContent?.replace(/top/i, "").trim());

describe("CatalogueBox", () => {
  it("pushes and pops a stack by clicking its buttons", async () => {
    const { container } = render(<CatalogueBox id="stack_demo" spec={checked(STACK_SPEC)} />);
    expect(cells(container)).toEqual(["1", "2", "3"]);
    fireEvent.click(screen.getByRole("button", { name: "Push 4" }));
    expect(await screen.findByText("4")).toBeTruthy();
    expect(cells(container)).toEqual(["1", "2", "3", "4"]);
    fireEvent.click(screen.getByRole("button", { name: "Pop" }));
    fireEvent.click(screen.getByRole("button", { name: "Pop" }));
    await vi.waitFor(() => expect(cells(container)).toEqual(["1", "2"]));
    expect(describeLiveWidget("stack_demo")?.state).toBe('{"stack":[1,2]}');
  });

  it("lets cards in a row share its width while badges keep their own size (phase 7 r11 eval)", () => {
    const spec = checked({ root: "r", elements: {
      r: { type: "Row", props: { gap: "lg" }, children: ["c1", "c2", "b"] },
      c1: { type: "Card", props: { title: "C" }, children: [] },
      c2: { type: "Card", props: { title: "Java" }, children: [] },
      b: { type: "Badge", props: { text: "new" }, children: [] },
    } });
    const { container } = render(<CatalogueBox id="langs" spec={spec} />);
    const row = container.querySelector("section")!.parentElement!;
    expect(row.className).toContain("[&>section]:grow");
    expect(row.className).toContain("[&>section]:basis-48");
    expect(row.className).toContain("flex-wrap");
  });

  it("sends tell_tutor to the tutor with the box id", () => {
    const onTellTutor = vi.fn();
    const spec = checked({ root: "b", elements: { b: { type: "Button", props: { label: "Done" }, on: { press: { action: "tell_tutor", params: { message: "I finished" } } } } } });
    render(<CatalogueBox id="exercise" spec={spec} onTellTutor={onTellTutor} />);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    return vi.waitFor(() => expect(onTellTutor).toHaveBeenCalledWith("exercise", "I finished"));
  });

  it("names the bad prop in the box instead of crashing, leaving the page up", () => {
    // A table row that is not a list gets past nothing but a hand-built spec: draw it unchecked.
    const spec = { root: "t", elements: { t: { type: "Table", props: { columns: ["a"], rows: [5] }, children: [] } } } as unknown as Spec;
    const { container } = render(<CatalogueBox id="broken" spec={spec} />);
    expect(container.querySelector("[data-widget-error]")?.getAttribute("data-widget-error")).toMatch(/^Table got a bad value: rows\.0: /);
  });

  it("checks values that come from state, which skip the spec check", () => {
    // control_element can set any value; a string where ArrayView wants indexes must be reported, not crash.
    const spec = { root: "a", state: { hi: "top" }, elements: { a: { type: "ArrayView", props: { items: [1, 2], highlight: { $state: "/hi" } }, children: [] } } } as unknown as Spec;
    const { container } = render(<CatalogueBox id="from-state" spec={spec} />);
    expect(container.querySelector("[data-widget-error]")?.getAttribute("data-widget-error")).toMatch(/^ArrayView got a bad value: highlight/);
  });

  it("treats an optional value that resolves to nothing (state not set yet) as not given", () => {
    const spec = { root: "a", state: {}, elements: { a: { type: "ArrayView", props: { items: [1, 2], highlight: { $computed: "min", args: { of: { $state: "/hi" } } } }, children: [] } } } as unknown as Spec;
    const { container } = render(<CatalogueBox id="unset" spec={spec} />);
    expect(container.querySelector("[data-widget-error]")).toBeNull();
    expect(container.querySelector('[data-index="0"]')).not.toBeNull();
  });

  it("still reports a required value that resolves to nothing", () => {
    const spec = { root: "a", state: {}, elements: { a: { type: "ArrayView", props: { items: { $state: "/missing" } }, children: [] } } } as unknown as Spec;
    const { container } = render(<CatalogueBox id="no-items" spec={spec} />);
    expect(container.querySelector("[data-widget-error]")?.getAttribute("data-widget-error")).toMatch(/^ArrayView got a bad value: items/);
  });

  it("accepts a single highlight index as well as a list", () => {
    const spec = { root: "a", state: { hi: 1 }, elements: { a: { type: "ArrayView", props: { items: ["x", "y"], highlight: { $state: "/hi" } }, children: [] } } } as unknown as Spec;
    const { container } = render(<CatalogueBox id="one" spec={spec} />);
    expect(container.querySelector("[data-widget-error]")).toBeNull();
    expect(container.querySelector('[data-index="1"] > div')?.className).toContain("border-primary");
  });
});
