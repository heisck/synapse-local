// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkstationRail, groupWorkstations } from "@/components/workspace/workstation-rail";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const ws = (id: string, opened: string, extra: Partial<WorkstationRecord> = {}): WorkstationRecord => ({
  id, name: id, filePath: `/docs/${id}.pdf`, format: "pdf", fingerprint: "f".repeat(64), pageCount: 5, currentPage: 1,
  active: false, createdAt: opened, lastOpenedAt: opened, ...extra,
});

describe("groupWorkstations", () => {
  it("puts pinned first, then groups by name, then the rest, most recent first inside each", () => {
    const sections = groupWorkstations([
      ws("old", "2026-01-01"), ws("new", "2026-03-01"), ws("pin", "2026-02-01", { pinned: true }),
      ws("zoo", "2026-02-01", { group: "Zoology" }), ws("ana", "2026-02-01", { group: "Anatomy" }),
      ws("pinned-in-group", "2026-04-01", { pinned: true, group: "Anatomy" }),
    ]);
    expect(sections.map((s) => [s.label, s.items.map((w) => w.id)])).toEqual([
      ["Pinned", ["pinned-in-group", "pin"]], ["Anatomy", ["ana"]], ["Zoology", ["zoo"]], ["Other", ["new", "old"]],
    ]);
  });

  it("labels a plain list Workstations and returns nothing for no workstations", () => {
    expect(groupWorkstations([ws("a", "2026-01-01")]).map((s) => s.label)).toEqual(["Workstations"]);
    expect(groupWorkstations([])).toEqual([]);
  });
});

describe("WorkstationRail", () => {
  function setup(props: Partial<Parameters<typeof WorkstationRail>[0]> = {}) {
    const handlers = { onExpandedChange: vi.fn(), onSelect: vi.fn(), onCreate: vi.fn(), onTogglePin: vi.fn(), onRename: vi.fn(), onClearHistory: vi.fn(), onForgetContext: vi.fn(), onRemove: vi.fn() };
    render(<WorkstationRail workstations={[ws("deck", "2026-01-01")]} selectedId="deck" expanded {...handlers} {...props} />);
    return handlers;
  }

  it("opens from the logo when collapsed and shows only icons", () => {
    const h = setup({ expanded: false });
    expect(screen.queryByText("deck")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open workstations" }));
    expect(h.onExpandedChange).toHaveBeenCalledWith(true);
  });

  it("shows the extra slot (voice mode's model label and options) only while expanded", () => {
    setup({ extra: <p>claude-code · haiku</p> });
    expect(screen.getByTestId("rail-extra").textContent).toBe("claude-code · haiku");
  });

  it("splits the open rail in two equal halves that scroll on their own, with no scrollbar, when voice options show (owner, 2026-12-11)", () => {
    setup({ extra: <p>claude-code · haiku</p> });
    const options = screen.getByTestId("rail-extra");
    const list = screen.getByRole("navigation", { name: "Workstation list" });
    for (const half of [options, list]) {
      expect(half.className).toContain("flex-1");
      expect(half.className).toContain("basis-0");
      expect(half.className).toContain("overflow-y-auto");
      expect(half.className).toContain("scrollbar-hidden");
    }
  });

  it("opens a row's menu upward when the row sits in the lower half of the list", () => {
    setup();
    const list = screen.getByRole("navigation", { name: "Workstation list" });
    const button = screen.getByRole("button", { name: "Actions for deck" });
    list.getBoundingClientRect = () => ({ top: 0, height: 400, bottom: 400, left: 0, right: 300, width: 300, x: 0, y: 0, toJSON: () => ({}) });
    button.getBoundingClientRect = () => ({ top: 300, height: 32, bottom: 332, left: 250, right: 282, width: 32, x: 250, y: 300, toJSON: () => ({}) });
    fireEvent.click(button);
    expect(screen.getByRole("menu", { name: "deck actions" }).getAttribute("data-opens")).toBe("up");
    fireEvent.click(button);
    button.getBoundingClientRect = () => ({ top: 20, height: 32, bottom: 52, left: 250, right: 282, width: 32, x: 250, y: 20, toJSON: () => ({}) });
    fireEvent.click(button);
    expect(screen.getByRole("menu", { name: "deck actions" }).getAttribute("data-opens")).toBe("down");
  });

  it("hides the extra slot while collapsed", () => {
    setup({ expanded: false, extra: <p>claude-code · haiku</p> });
    expect(screen.queryByTestId("rail-extra")).toBeNull();
  });

  it("selects a workstation, marks the current one, and closes", () => {
    const h = setup();
    const row = screen.getByRole("button", { name: /^deck/ });
    expect(row.getAttribute("aria-current")).toBe("true");
    fireEvent.click(row);
    expect(h.onSelect).toHaveBeenCalledWith("deck");
    expect(h.onExpandedChange).toHaveBeenCalledWith(false);
  });

  it("keeps pin, clear history, forget context and remove in the row's three-dot menu", () => {
    const h = setup();
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Actions for deck" }));
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: /Pin to top/ }));
    expect(h.onTogglePin).toHaveBeenCalledWith(expect.objectContaining({ id: "deck" }));
    expect(screen.queryByRole("menu")).toBeNull();
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: /Clear history/ }));
    expect(h.onClearHistory).not.toHaveBeenCalled(); // asks once more: it cannot be undone
    // The row asks in place, Accept | Cancel, so the menu keeps its size; Cancel brings the row back.
    const confirm = screen.getByRole("group", { name: "Clear all history? This cannot be undone" });
    expect(screen.getByText("You sure?")).toBeTruthy();
    expect(document.activeElement).toBe(within(confirm).getByRole("menuitem", { name: "Cancel" }));
    fireEvent.click(within(confirm).getByRole("menuitem", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: /Clear all history/ })).toBeNull();
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(h.onClearHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitem", { name: /Clear history/ }));
    fireEvent.click(within(screen.getByRole("group", { name: /Clear all history/ })).getByRole("menuitem", { name: "Accept" }));
    expect(h.onClearHistory).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: /Forget model context/ }));
    expect(h.onForgetContext).toHaveBeenCalledTimes(1);
  });

  it("renames a workstation in place: Enter saves, Escape keeps the old name", () => {
    const h = setup();
    const rename = () => {
      fireEvent.click(screen.getByRole("button", { name: "Actions for deck" }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Rename/ }));
      return screen.getByRole("textbox", { name: "New name for deck" }) as HTMLInputElement;
    };
    let input = rename();
    expect(input.value).toBe("deck");
    fireEvent.change(input, { target: { value: "  Compilers week 3  " } });
    fireEvent.submit(input.form!);
    expect(h.onRename).toHaveBeenCalledWith(expect.objectContaining({ id: "deck" }), "Compilers week 3");
    input = rename();
    fireEvent.change(input, { target: { value: "Something else" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(h.onRename).toHaveBeenCalledTimes(1);
    expect(h.onExpandedChange).not.toHaveBeenCalledWith(false); // Escape left the rail open
  });

  it("raises the open menu above the rows below it", () => {
    setup({ workstations: [ws("deck", "2026-01-02"), ws("notes", "2026-01-01")] });
    fireEvent.click(screen.getByRole("button", { name: "Actions for deck" }));
    expect(screen.getByRole("menu").parentElement!.className).toContain("z-30");
  });

  it("asks once more before removing, and Escape closes the menu before the rail", () => {
    const h = setup();
    fireEvent.click(screen.getByRole("button", { name: "Actions for deck" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Remove workstation/ }));
    expect(h.onRemove).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(h.onExpandedChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Actions for deck" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Remove workstation/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "Remove workstation? Your file is kept" })).getByRole("menuitem", { name: "Accept" }));
    expect(h.onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: "deck" }));
  });

  it("starts a new workstation and closes on Escape", () => {
    const h = setup();
    fireEvent.click(screen.getByRole("button", { name: /New workstation/ }));
    expect(h.onCreate).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(h.onExpandedChange).toHaveBeenLastCalledWith(false);
  });

  it("is out of reach while hidden during voice mode", () => {
    setup({ expanded: false, hideWhenCollapsed: true });
    expect(screen.getByTestId("workstation-rail").hasAttribute("inert")).toBe(true);
  });
});
