import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { PlanProgressOverlay } from "@/components/plan/plan-progress-overlay";

vi.mock("@/lib/plan/plan-sounds", () => ({ playCompletionChime: vi.fn() }));

it("keeps the heading and final action reachable when the progress screen is taller than the window", async () => {
  await page.viewport(844, 280);
  const section = { id: "line", title: "How queues preserve order", done: 1, total: 7 };
  const { container } = await render(
    <PlanProgressOverlay
      nodeIndex={1}
      nodeTitle="First in, first out"
      tier="lesson"
      stars={3}
      missedConcepts={["Order of arrival", "Serving from the front"]}
      trail={{
        levelsDone: 1, levelsTotal: 7, sections: [section], section: { ...section, position: 1 },
        courseFinished: false, next: null,
      }}
      onBackToTrail={vi.fn()}
    />,
  );
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
  dialog.scrollTop = 0;
  expect(dialog.querySelector("h3")!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  dialog.scrollTop = dialog.scrollHeight;
  expect(dialog.querySelector("button")!.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight);
});
