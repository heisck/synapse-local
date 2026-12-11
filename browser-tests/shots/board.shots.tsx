// Screenshots of real model-built boards (saved replay boxes) with the reply card, for a look by eye after changing the
// board, the caption or the centring. Not a test: run `npm run shots:board`, then open browser-tests/shots/out/*.png.
import { it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { CanvasBoard } from "@/components/workspace/canvas-board";
import { CaptionCard } from "@/components/workspace/caption-card";
import { VoiceMascot, VoiceStage } from "@/components/voice/voice-stage";
import { DEFAULT_VOICE_SCREEN } from "@/lib/voice/voice-screen";
import { EMPTY_CANVAS, putCanvasElements } from "@/lib/workspace/canvas-state";
import arch from "../../replay-tests/corpus/claude-code-haiku-final-s5_arch-a58f53.json";
import flow from "../../replay-tests/corpus/claude-code-haiku-final-s4_flow-c1555a.json";
import outline from "../../replay-tests/corpus/claude-code-haiku-final-s8_outline-07dee9.json";
const words = "A compiler has three parts. The front end reads your code and checks it. The middle improves it, and the back end writes machine code for the chip.".split(" ");
const layouts: [string, unknown[], number, number, number, number][] = [
  ["three", [{ ...arch.box, kind: "widget", column: 1, row: 1, columnSpan: 2 }, { ...flow.box, kind: "widget", column: 1, row: 2 }, { ...outline.box, kind: "widget", column: 2, row: 2 }], 2, 2, 1440, 860],
  ["one", [{ ...arch.box, kind: "widget", column: 1, row: 1 }], 1, 1, 1440, 860],
  ["phone", [{ ...flow.box, kind: "widget", column: 1, row: 1 }], 1, 1, 390, 760],
];
for (const [name, items, columns, rows, width, height] of layouts) it(name, async () => {
  const c = putCanvasElements(EMPTY_CANVAS, items, columns, rows);
  if (!c.ok) throw new Error(c.error);
  await page.viewport(width, height);
  // The real stage: the mascot floats over the board in its corner, so the boxes get the full height.
  await render(<div style={{ width, height, display: "flex", flexDirection: "column", padding: 12, boxSizing: "border-box" }} className="bg-background text-foreground">
    <VoiceStage prefs={DEFAULT_VOICE_SCREEN} canvas orb={<VoiceMascot state="speaking" small />} words={null} controls={<span />} controlsVisible={false}
      visual={<CanvasBoard canvas={c.canvas} slide={null} mascotCorner={DEFAULT_VOICE_SCREEN.mascotCorner}
        reply={<CaptionCard text={words.join(" ")} words={words} current={14} userText="how does a compiler work" history={[{ userText: "hi", assistantText: "hello" }]} />} />} />
  </div>);
  await new Promise((r) => setTimeout(r, 3500));
  await page.screenshot({ path: "out/" + name + ".png" });
});
