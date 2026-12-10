import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DocHelperCancelledError, DocHelperClient } from "@/lib/documents/doc-helper-client";

/**
 * Layer 5 target "OCR page switching: immediate cancellation and reprioritization" (phase 6 chunk 2), measured on the
 * real OCR worker: the learner asks for another page while the last one is still being read. The old job must be
 * dropped at once, and the new page must not wait for the old one to finish.
 */

/**
 * A scanned-looking PDF: each page is only a picture of `lines` lines of text, so the worker must OCR it (a PDF with a
 * text layer is read directly and finishes in milliseconds). Drawn with Pillow through uv, as the worker itself runs.
 */
function writeScannedPdf(file: string, pages: number, lines: number) {
  const code = [
    "import sys",
    "from PIL import Image, ImageDraw, ImageFont",
    "font = ImageFont.load_default(size=26)",
    "pages = []",
    `for p in range(${pages}):`,
    "    img = Image.new('RGB', (1240, 1754), 'white')",
    "    d = ImageDraw.Draw(img)",
    `    for i in range(${lines}):`,
    "        d.text((80, 80 + i * 36), f'Page {p + 1} line {i + 1}: a compiler reads source code and builds tokens.', fill='black', font=font)",
    "    pages.append(img)",
    "pages[0].save(sys.argv[1], save_all=True, append_images=pages[1:], resolution=150)",
  ].join("\n");
  execFileSync("uv", ["run", "--python", "3.12", "--with", "pillow>=10.1", "python", "-I", "-c", code, file], { stdio: "pipe" });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-ocr-switch-"));
const pdf = path.join(dir, "switch.pdf");
const client = new DocHelperClient({ requestTimeoutMs: 120_000 });
afterAll(async () => {
  await client.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("OCR page switching", () => {
  it("drops the old page's job at once and reads the new page without waiting for the old one", async () => {
    writeScannedPdf(pdf, 5, 40);
    const timed = async (page: number) => { const t = performance.now(); const result = await client.processPage(pdf, page); return { ms: performance.now() - t, result }; };
    // The first call starts the worker and loads the OCR models; it is not part of the measurement.
    await timed(1);
    const alone = [await timed(2), await timed(3)];
    const aloneMs = Math.min(...alone.map((a) => a.ms));
    expect(alone[0]!.result.elements.length).toBeGreaterThan(0);

    const switches: Array<{ dropMs: number; nextMs: number }> = [];
    for (const [old, next, after] of [[4, 5, 250], [2, 3, 500]] as const) {
      const controller = new AbortController();
      const oldJob = client.processPage(pdf, old, { signal: controller.signal }).then(() => "finished", (e: unknown) => e);
      await new Promise((resolve) => setTimeout(resolve, after));
      const abortedAt = performance.now();
      controller.abort();
      const outcome = await oldJob;
      const dropMs = performance.now() - abortedAt;
      expect(outcome).toBeInstanceOf(DocHelperCancelledError);
      const { ms: nextMs } = await timed(next);
      switches.push({ dropMs, nextMs });
    }
    // Written straight to stdout: the results are the point of this test, and vitest hides console output.
    process.stdout.write(`[OcrSwitch] measured ${JSON.stringify({
      aloneMs: Math.round(aloneMs),
      switches: switches.map((s) => ({ dropMs: Number(s.dropMs.toFixed(1)), nextMs: Math.round(s.nextMs), waitedForOldMs: Math.round(s.nextMs - aloneMs) })),
    })}\n`);
    for (const s of switches) {
      // Dropped at once on our side; the worker stops at its next cancel check, so the new page costs at most one OCR stage more.
      expect(s.dropMs).toBeLessThan(20);
      expect(s.nextMs).toBeLessThan(aloneMs * 1.5 + 500);
    }
  }, 300_000);
});
