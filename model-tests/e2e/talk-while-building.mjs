// Live check of chunk 34 (phase 5): the learner speaks while a box is being built and the voice is quiet.
// "comment": a quick question; the talker answers and the build goes on to land its box.
// "redirect": the learner asks for something else; the build stops and a new turn builds what they asked.
// Usage: BASE=http://127.0.0.1:3917 WS=<test workstation> DEV_LOG=<server log> node model-tests/e2e/talk-while-building.mjs claude-code haiku
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { readLogSince } from "./read-dev-log.mjs";
import { shareVoiceHelper } from "./share-voice-helper.mjs";

const [, , provider = "claude-code", model = "haiku", only] = process.argv;
const BASE = process.env.BASE ?? "http://127.0.0.1:3917", WS = process.env.WS, DEV_LOG = process.env.DEV_LOG ?? "dev.log";
const OUT = process.env.OUT_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "synapse-aside-"));
const H = { "content-type": "application/json", origin: BASE };
if (!WS) throw new Error("Set WS to the test workstation id.");

const body = await (await fetch(`${BASE}/api/workstations`, { headers: H })).json();
const active = (Array.isArray(body) ? body : body.workstations ?? []).find((w) => w.active);
if (active?.id !== WS) {
  console.error(`STOPPED: the active workstation is ${active?.id ?? "none"}, not the test's ${WS}.`);
  process.exit(2);
}
await fetch(`${BASE}/api/workstations/${WS}`, { method: "PATCH", headers: H, body: JSON.stringify({ providerId: provider, model }) });

const BUILD = "Build me an interactive widget of the water cycle, with a slider for the temperature that changes how fast water evaporates.";
const CASES = [
  ["comment", "Quick question while you build: what does evaporation mean?", (log, boxes) =>
    /the talker answered; the build goes on/.test(log) && !/stopping the build/.test(log) && boxes > 0],
  ["redirect", "Actually, stop that. Show me a diagram of photosynthesis instead.", (log) =>
    /stopping the build for what the learner said/.test(log)],
];

const results = [];
// A model that talks all through its build leaves no quiet moment to speak in: that try proves nothing, so try again.
const TRIES = Number(process.env.TRIES ?? 3);
for (const [name, aside, check] of CASES.filter(([n]) => !only || n === only)) for (let attempt = 1; attempt <= TRIES; attempt++) {
  await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { method: "DELETE", headers: H });
  const logStart = fs.statSync(DEV_LOG).size;
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const p = await b.newPage({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });
  await shareVoiceHelper(p, BASE);
  const voiceLog = [], spoken = [], errors = [], t0 = Date.now();
  p.on("console", (m) => { if (/voice-mode/.test(m.text())) voiceLog.push(`${Date.now() - t0}ms ${m.text().slice(0, 200)}`); if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  p.on("request", (r) => { if (r.url().includes("/v1/audio/speech")) spoken.push(`${Date.now() - t0}ms ${JSON.parse(r.postData() ?? "{}").input ?? ""}`); });
  let askedAt = null, askedHow = "", failure = "";
  try {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: /Voice mode|Resume voice/ }).click();
    await p.waitForFunction(() => typeof window.synapseTestAside === "function", null, { timeout: 30000 });
    await p.waitForTimeout(1500);
    const turn = p.evaluate((text) => window.synapseTestTurn(text), BUILD);
    // Speak the moment the build goes quiet: the box is being drafted and the voice has nothing left to say.
    for (const until = Date.now() + 180_000; askedAt === null && Date.now() < until;) {
      const how = await p.evaluate((text) => window.synapseTestAside(text), aside);
      if (how) { askedAt = Date.now() - t0; askedHow = how; }
      else await p.waitForTimeout(250);
    }
    if (askedAt === null) failure = "the build never went quiet";
    await turn;
    // A redirect starts a new turn; let it finish too.
    await p.waitForFunction(() => /Listening|unavailable/i.test(document.querySelector("[aria-live=polite].sr-only")?.textContent ?? "Listening"), null, { timeout: 240000, polling: 500 }).catch(() => {});
    await p.waitForTimeout(3000);
    await p.screenshot({ path: path.join(OUT, `aside-${provider}-${model}-${name}.png`) });
  } catch (error) { failure = String(error).slice(0, 200); }
  await b.close();
  const log = readLogSince(DEV_LOG, logStart);
  const canvas = (await (await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { headers: H })).json()).canvas;
  const boxes = canvas.elements.filter((e) => !e.hidden && e.kind !== "slide");
  const browserLog = voiceLog.join("\n");
  const passed = !failure && check(browserLog, boxes.length);
  const row = { case: name, attempt, passed, seconds: Math.round((Date.now() - t0) / 1000), askedAtMs: askedAt, askedHow, boxes: boxes.map((e) => `${e.id}:${e.kind}`), failure, errors: errors.slice(0, 3),
    aside: voiceLog.filter((l) => /talker|build|stopping|dropped/.test(l)), spoken };
  results.push(row);
  console.log(JSON.stringify(row));
  fs.writeFileSync(path.join(OUT, `aside-${name}-${attempt}-dev.log`), log);
  if (askedAt !== null) break;
}
fs.writeFileSync(path.join(OUT, `aside-${provider}-${model}.json`), JSON.stringify(results, null, 1));
const decided = results.filter((r) => r.askedAtMs !== null);
console.log(`SUMMARY ${provider}/${model}: ${decided.filter((r) => r.passed).length}/${decided.length} passed; ${results.length - decided.length} tries had no quiet moment`);
