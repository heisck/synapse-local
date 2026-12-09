import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkWidgetSpec, shorthandSpec } from "@/lib/widgets/check-widget-spec";
import { QUIZ_ANSWER_ALIASES } from "@/lib/widgets/widget-catalog";

/**
 * Every spec a real model sent for our own components in an eval (replay-tests/spec-corpus/, filled by
 * scripts/harvest-replay-boxes.mjs), run through today's spec checker. Each was drawn when it was harvested, so a
 * refusal now means a catalogue change would refuse what models really write, which hand-written tests miss. The
 * checker may repair values (a quiz answer given as its option's text becomes its index) but must not drop any prop
 * the model sent.
 */
const CORPUS = path.resolve(__dirname, "spec-corpus");
const COMPONENT_OF_KIND: Record<string, string> = { chart: "Chart", quiz: "Quiz", diagram: "Diagram", image: "Image", video: "Video" };

interface SpecEntry { source: { run: string; step: string }; contentHash: string; box: { id: string; kind: string; data: Record<string, unknown> } }

const entries = fs.existsSync(CORPUS)
  ? fs.readdirSync(CORPUS).filter((name) => name.endsWith(".json")).sort().map((name) => ({ name, entry: JSON.parse(fs.readFileSync(path.join(CORPUS, name), "utf-8")) as SpecEntry }))
  : [];

/** Quiz answer names read into `answer`, so not lost when the checked question no longer has them. */
const READ_AS_ANSWER: ReadonlySet<string> = new Set(QUIZ_ANSWER_ALIASES);

/** Paths of keys in `sent` that are missing from `kept`, e.g. `elements.main.props.caption`. */
function droppedKeys(sent: unknown, kept: unknown, at = ""): string[] {
  if (!sent || typeof sent !== "object" || !kept || typeof kept !== "object") return [];
  return Object.entries(sent).filter(([key]) => !(READ_AS_ANSWER.has(key) && /questions\.\d+$/.test(at))).flatMap(([key, value]) => (key in kept ? droppedKeys(value, (kept as Record<string, unknown>)[key], `${at}${at ? "." : ""}${key}`) : [`${at}${at ? "." : ""}${key}`]));
}

describe("real model specs replayed through the spec checker", () => {
  it("has a corpus to replay", () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)("$name is still accepted, with every prop kept", ({ entry }) => {
    const { kind, data } = entry.box;
    const sent = data.root ? data : (shorthandSpec(COMPONENT_OF_KIND[kind], data) as Record<string, unknown>);
    const result = checkWidgetSpec(structuredClone(sent));
    expect(result.ok ? "" : result.error).toBe("");
    if (result.ok) expect(droppedKeys(sent, result.spec)).toEqual([]);
  });
});
