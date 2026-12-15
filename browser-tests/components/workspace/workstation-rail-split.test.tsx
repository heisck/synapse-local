// The rail with voice options open, in real Chromium: two equal halves, each scrolling with no scrollbar (owner, 2026-12-11).
import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { WorkstationRail } from "@/components/workspace/workstation-rail";
import { VoiceOptions } from "@/components/voice/voice-options";
import { DEFAULT_VOICE_SCREEN } from "@/lib/voice/voice-screen";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const decks: WorkstationRecord[] = Array.from({ length: 14 }, (_, i) => ({
  id: `ws-${i}`, name: `Lecture ${i + 1}`, filePath: `/docs/${i}.pdf`, format: "pdf", fingerprint: "f".repeat(64), pageCount: 53,
  currentPage: 5, active: false, createdAt: "2026-12-01T00:00:00Z", lastOpenedAt: `2026-12-${String(10 - (i % 9)).padStart(2, "0")}T00:00:00Z`,
}));
const noop = () => {};

async function showRail(height: number) {
  await page.viewport(1440, height);
  await render(
    <WorkstationRail workstations={decks} selectedId="ws-0" expanded onExpandedChange={noop} onSelect={noop} onCreate={noop}
      onTogglePin={noop} onRename={noop} onClearHistory={noop} onForgetContext={noop} onRemove={noop}
      extra={<div className="flex flex-col gap-0.5"><p className="px-2.5 pb-1 text-xs font-semibold text-muted-foreground">codex · gpt-6-luna</p>
        <VoiceOptions prefs={DEFAULT_VOICE_SCREEN} handsFree hasDocument onToggleSlides={noop} onToggleHandsFree={noop} onChange={noop} /></div>} />,
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  const options = document.querySelector<HTMLElement>("[data-testid=rail-extra]")!;
  const list = document.querySelector<HTMLElement>("nav[aria-label='Workstation list']")!;
  return { options, list };
}

describe("WorkstationRail with voice options", () => {
  it("gives the options and the workstation list equal halves, each scrolling with no scrollbar", async () => {
    const { options, list } = await showRail(900);
    const a = options.getBoundingClientRect().height;
    const b = list.getBoundingClientRect().height;
    expect(Math.abs(a - b)).toBeLessThanOrEqual(2);
    expect(a).toBeGreaterThan(200);
    for (const half of [options, list]) {
      expect(half.offsetWidth - half.clientWidth).toBe(0);
      expect(half.scrollHeight).toBeGreaterThan(half.clientHeight);
      expect(half.getAttribute("data-scroll-fade")).toBe("bottom");
    }
    list.scrollTop = list.scrollHeight;
    list.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(list.getAttribute("data-scroll-fade")).toBe("top");
    await page.screenshot({ path: "../../shots/out/rail-900.png" });
  });

  it("keeps every option reachable on a short screen", async () => {
    const { options } = await showRail(600);
    options.scrollTop = options.scrollHeight;
    options.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const last = [...options.querySelectorAll<HTMLElement>("[role=menuitemradio], [role=menuitemcheckbox]")].at(-1)!.getBoundingClientRect();
    const box = options.getBoundingClientRect();
    expect(last.bottom).toBeLessThanOrEqual(box.bottom);
    expect(last.top).toBeGreaterThanOrEqual(box.top);
    await page.screenshot({ path: "../../shots/out/rail-600.png" });
  });
});
