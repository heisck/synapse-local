#!/usr/bin/env node
// Copies the boxes real models made in eval runs into the replay corpus, one file per distinct box, so
// `npm run test:replay` can re-check every one without calling a model: widget HTML into replay-tests/corpus/ (run in
// Chromium), specs for our own components (ui, chart, quiz, diagram, image, video) into replay-tests/spec-corpus/.
// Usage: node scripts/harvest-replay-boxes.mjs <eval OUT_DIR or traces dir> [...more]
// Reads every step's `traces/<provider>-<model>/<nn>-<step>/canvas.json` and every run's final canvas in
// `teach-<provider>-<model>.json` below the given folders.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CORPUS = path.resolve(import.meta.dirname, "..", "replay-tests", "corpus");
/** Specs the model sent for our own components (ui, chart, quiz, ...), replayed through the spec checker. */
const SPEC_CORPUS = path.resolve(import.meta.dirname, "..", "replay-tests", "spec-corpus");
const SPEC_KINDS = new Set(["ui", "chart", "quiz", "diagram", "image", "video"]);

function findCanvasFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findCanvasFiles(full));
    else if (entry.name === "canvas.json" || /^teach-.+\.json$/.test(entry.name)) found.push(full);
  }
  return found;
}

const roots = process.argv.slice(2);
if (!roots.length) {
  console.error("Usage: node scripts/harvest-replay-boxes.mjs <eval output folder> [...more]");
  process.exit(2);
}
const hashesIn = (dir) => {
  fs.mkdirSync(dir, { recursive: true });
  return new Set(fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf-8")).contentHash));
};
const existing = hashesIn(CORPUS);
const existingSpecs = hashesIn(SPEC_CORPUS);
let added = 0, seen = 0, specsSeen = 0, specsAdded = 0;
for (const file of roots.flatMap((root) => findCanvasFiles(path.resolve(root)))) {
  // <...>/traces/<provider>-<model>/<nn>-<step>/canvas.json, or <...>/<run folder>/teach-<provider>-<model>.json
  const isStep = path.basename(file) === "canvas.json";
  const [runName, stepName] = isStep ? path.dirname(file).split(path.sep).slice(-2) : [path.basename(file, ".json").replace(/^teach-/, ""), "final"];
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (error) {
    console.warn("[HarvestReplay] skipped a canvas that is not JSON", { file, error: String(error) });
    continue;
  }
  for (const box of (saved.final ?? saved.canvas ?? saved).elements ?? []) {
    if (SPEC_KINDS.has(box.kind) && box.data && typeof box.data === "object") {
      specsSeen += 1;
      const contentHash = createHash("sha256").update(JSON.stringify(box.data)).digest("hex").slice(0, 16);
      if (existingSpecs.has(contentHash)) continue;
      existingSpecs.add(contentHash);
      const name = `${runName}-${stepName.replace(/^\d+-/, "")}-${box.id}`.replace(/[^\w-]+/g, "_").slice(0, 80);
      const entry = { source: { run: runName, step: stepName, harvested: new Date().toISOString().slice(0, 10) }, contentHash, box: { id: box.id, kind: box.kind, data: box.data } };
      fs.writeFileSync(path.join(SPEC_CORPUS, `${name}-${contentHash.slice(0, 6)}.json`), `${JSON.stringify(entry, null, 2)}\n`);
      specsAdded += 1;
      continue;
    }
    if (box.kind !== "widget" || typeof box.content !== "string" || !box.content.trim()) continue;
    seen += 1;
    const contentHash = createHash("sha256").update(box.content).digest("hex").slice(0, 16);
    if (existing.has(contentHash)) continue;
    existing.add(contentHash);
    const name = `${runName}-${stepName.replace(/^\d+-/, "")}-${box.id}`.replace(/[^\w-]+/g, "_").slice(0, 80);
    const entry = {
      source: { run: runName, step: stepName, harvested: new Date().toISOString().slice(0, 10) },
      contentHash,
      // Faults of the model's own code, seen when this box was added: the replay fails on any other.
      knownModelFaults: [],
      box: { id: box.id, title: box.title ?? "", content: box.content },
    };
    fs.writeFileSync(path.join(CORPUS, `${name}-${contentHash.slice(0, 6)}.json`), `${JSON.stringify(entry, null, 2)}\n`);
    added += 1;
  }
}
console.info("[HarvestReplay] done", { widgetsSeen: seen, added, corpus: existing.size, specsSeen, specsAdded, specCorpus: existingSpecs.size });
