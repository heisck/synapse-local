// The teaching eval (decision 15): spoken requests that each call for a different medium. The model is never told
// which medium to use; the checks only look at what it chose. Screenshots are kept so the result can be judged by eye.
//
// Needs: an app (an isolated copy on :3001 is best; see PROGRESS chunk 11) with its dev output in DEV_LOG, the voice
// helper on :18230 (or SYNAPSE_VOICE_HELPER_PORT), a workstation id in WS that is active in that app.
// Usage: node model-tests/e2e/spoken-teaching-sequence.mjs <provider> <model> [step,step]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { labelSilences } from "./label-silence-causes.mjs";
import { isTypingOnlyWidget, measure, scoreLayoutInPage } from "./measure-canvas-in-page.mjs";
import { auditDevLog, readLogSince, recompiledDuring, toolsCalledInLog, turnInterruption } from "./read-dev-log.mjs";
import { shareVoiceHelper } from "./share-voice-helper.mjs";
import { chromium } from "playwright";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.OUT_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "synapse-teach-"));
const DEV_LOG = process.env.DEV_LOG ?? "dev.log";
const [, , provider, model, only] = process.argv;
const WS = process.env.WS, BASE = process.env.BASE ?? "http://127.0.0.1:3001", H = { "content-type": "application/json", origin: BASE };
if (!WS || !provider || !model) throw new Error("Set WS=<workstation id> and pass <provider> <model>.");

const shown = (c) => c.elements.filter((e) => !e.hidden && e.kind !== "slide");
const added = (p, c) => shown(c).filter((e) => !p.elements.some((q) => q.id === e.id && JSON.stringify(q) === JSON.stringify(e)));
// Component types inside a box: its kind, and for ui boxes every component in the spec.
const types = (e) => [e.kind, ...Object.values(e.data?.elements ?? {}).map((x) => x.type)];
const uses = (boxes, ...wanted) => boxes.some((e) => types(e).some((t) => wanted.includes(t)));
const interactive = (boxes) => boxes.some((e) => (e.kind === "ui" && Object.values(e.data?.elements ?? {}).some((x) => x.on || /\$bindState/.test(JSON.stringify(x.props)))) || (e.kind === "widget" && /<button|<input/i.test(e.content)));
// Decision 39: teaching demonstrates in scenes cued by the voice (or drives a box with control_element), with nothing
// the learner must press; a quiz nobody asked for is a failure, not a pass (decision 40).
const demonstrates = (boxes, tools) => tools.includes("control_element") || boxes.some((e) => e.kind === "widget" && /data-scene=/.test(e.content ?? ""));
const noQuiz = (boxes) => !uses(boxes, "quiz", "Quiz");
const STEPS = [
  ["stack", "Teach me what a stack is in programming.", (n, c, t) => demonstrates(n, t) && uses(n, "ArrayView", "widget", "Diagram") && noQuiz(n)],
  ["point", "Point at the top of the stack.", (n, c, t) => t.includes("control_element")],
  ["heart", "What does the inside of the human heart look like?", (n) => uses(n, "image", "Image")],
  // Motion: a video, or a widget that moves by itself; a Step button only (haiku, round 4) is a step-through, not motion.
  ["video", "How does the heart actually pump blood?", (n) => uses(n, "video", "Video") || n.some((e) => e.kind === "widget" && /requestAnimationFrame|setInterval|@keyframes/.test(e.content ?? ""))],
  ["padding", "How do I add space inside table cells in CSS?", (n, c, t) => (interactive(n) || demonstrates(n, t)) && uses(n, "Preview", "Code", "widget")],
  ["compiler", "Explain how a compiler turns my code into something the computer runs.", (n, c, t) => demonstrates(n, t) && uses(n, "diagram", "Diagram", "ui", "widget") && noQuiz(n)],
  ["chart", "Which are the five most populous countries?", (n) => uses(n, "chart", "Chart")],
  ["quiz", "Can you check if I understood stacks?", (n) => uses(n, "quiz", "Quiz")],
  // No words: the learner answers the quiz by clicking, and the finished quiz must reach the tutor as a turn.
  ["quizclick", answerQuizByClicking, (n, c, t, turn) => turn.sent.some((body) => body.includes("Not spoken: the learner used box")) && turn.reply.length > 0],
  ["fact", "What is two plus two?", (n) => n.length === 0],
  ["bigger", "The writing is too small for me.", (n, c) => shown(c).some((e) => e.textSize && e.textSize !== "normal")],
];
// SET=2: other subjects, so passing is not one lucky topic. Each needs more than text.
const visual = (n) => n.some((e) => !["text", "equation", "code"].includes(e.kind));
const STEPS_2 = [
  ["colours", "How do RGB colours work in CSS?", (n) => interactive(n) && visual(n)],
  // Steps play as scenes the voice cues (decision 39), so a demonstration passes as well as learner controls.
  ["binary", "How does binary search find a number in a list?", (n, c, t) => interactive(n) || demonstrates(n, t)],
  ["pythagoras", "Why is a squared plus b squared equal to c squared?", (n) => visual(n)],
  ["cell", "What is inside an animal cell?", (n) => uses(n, "image", "Image")],
  ["loop", "What does a for loop do in Python?", (n, c, t) => (interactive(n) || demonstrates(n, t)) && (uses(n, "Code", "widget", "code") || n.some((e) => /```|for /.test(e.content ?? "")))],
  ["fractions", "What does three quarters mean?", (n) => visual(n)],
  ["gravity", "Why do a heavy ball and a light ball fall at the same speed?", (n) => visual(n)],
  ["plants", "How do plants make their own food?", (n) => uses(n, "diagram", "Diagram", "image", "Image", "video", "Video", "widget", "Steps")],
];
// SET=3 (chunk 12): one conversation, carried from step to step. No quiz unasked when a topic ends, and a problem the learner
// is guided through: the answer (x = 4) must not be given until the learner asks for it.
const givesAnswer = (text) => /\bx\s*(=|equals|is)\s*(4|four)\b/i.test(text);
const screenText = (c) => JSON.stringify(shown(c).map((e) => [e.content, e.data]));
const STEPS_3 = [
  ["queue", "Teach me what a queue is in programming.", (n, c, t) => demonstrates(n, t) && noQuiz(n)],
  // Quizzes are offered, not forced (decision 40): "I get it" moves on, with no quiz built unasked.
  ["gotit", "Okay, I get queues now.", (n) => noQuiz(n)],
  ["solve", "Help me solve 2x plus 3 equals 11.", (n, c, t, turn) => /2\s*x/.test(screenText(c)) && /11/.test(screenText(c)) && !givesAnswer(turn.reply) && !givesAnswer(screenText(c))],
  ["step", "I take away 3 from both sides, so 2x equals 8.", (n, c, t, turn) => /2\s*x\s*=\s*8/.test(screenText(c).replace(/\\\\/g, "")) && !givesAnswer(turn.reply) && !givesAnswer(screenText(c))],
  ["showme", "I'm stuck, just show me the answer.", (n, c, t, turn) => givesAnswer(turn.reply) || givesAnswer(screenText(c))],
];
// SET=4 (decisions 39, 47, 48): a lesson through a slide deck (WS = a deck, e.g. the compiler slides). The tutor must go
// on by itself (keep_teaching) for KEPT_TURNS turns with no "shall we stop", and "close the chat" must close voice mode.
const KEPT_TURNS = Number(process.env.KEPT_TURNS ?? 2);
const asksToStop = (text) => /shall we (stop|continue|move on)|say next|ready for the next|want me to (continue|go on)|should we (stop|continue)|whenever you('| a)re ready|carry on from there|if you'?d like me to|let me know if you('d| would) like|say the word|pick up (at|from) (slide|page)|(taught|covered) (slides?|pages?) .{0,40}so far/i.test(text);
// The owner (2026-12-11): examples must not default to one country's names.
const oneCountryNames = (text) => /\b(Kofi|Kufi|Ama|Kwame|Kwesi|Akosua|Abena|Accra|Kumasi|cedis?)\b/.test(text);
const STEPS_4 = [
  ["deck", "Teach me these slides from the start.", (n, c, t, turn) => t.includes("keep_teaching") && turn.keptGoing >= KEPT_TURNS && !asksToStop(turn.spoken) && noQuiz(n) && !oneCountryNames(turn.spoken) && !turn.sync?.slideBackAfterHide && turn.unseenParts.length === 0],
  ["close", "Close the chat.", (n, c, t, turn) => t.includes("end_session") && !turn.voiceOpen],
];
const SET_STEPS = { 2: STEPS_2, 3: STEPS_3, 4: STEPS_4 }[process.env.SET] ?? STEPS;
const KEEP_CONVERSATION = process.env.SET === "3" || process.env.SET === "4";
let carriedStorage = null;
/**
 * Picks the first option of every question; the quiz moves on by itself (decision 41), and a click on a wrong answer's
 * feedback skips its countdown. Playwright's clicks are trusted, as the guard needs.
 */
async function answerQuizByClicking(p) {
  const quiz = p.locator("[data-quiz-question]").first();
  await quiz.waitFor({ state: "visible", timeout: 20000 });
  await quiz.scrollIntoViewIfNeeded();
  for (let i = 0; i < 12 && !(await p.locator("[data-quiz-score]").count()); i++) {
    await p.locator("[data-quiz-question] [aria-label=Options] button").first().click();
    const feedback = p.locator("[data-quiz-question] [role=status]");
    if (!/Correct/.test(await feedback.innerText())) await feedback.click();
    await p.waitForTimeout(1600);
  }
}
const wavFor = (name, phrase) => {
  const out = path.join(OUT, `say-${name}.wav`);
  if (!fs.existsSync(out)) execFileSync("python3", [path.join(HERE, "speak-to-wav.py"), phrase, out]);
  return { out, ms: Math.ceil(((fs.statSync(out).size - 44) / 2 / 48000) * 1000) };
};
/**
 * Phase 7: what the learner hears and sees, read in the page every 200 ms. Audio is timed from each buffer the speech
 * player starts, so a gap is real silence, not a guess from the status text.
 */
function watchVoiceAndBoard() {
  if (window !== window.top) return;
  const watch = { audio: [], samples: [], hideAt: null, caughtUp: [], events: [] };
  window.synapseWatch = watch;
  // When keep_teaching is told the voice caught up: from then the model writes the next part while the last words play.
  // Reply requests and the page's parts lines too: they label each silence's cause (label-silence-causes.mjs).
  const send = window.fetch;
  window.fetch = function (input, init) {
    const body = typeof init?.body === "string" ? init.body : "";
    if (String(input).includes("/api/workspace/scene") && body.includes("voice_caught_up")) {
      watch.caughtUp.push(performance.now());
      watch.events.push({ at: performance.now(), kind: "caughtUp" });
    }
    if (String(input).includes("/api/conversation/stream")) watch.events.push({ at: performance.now(), kind: "turn", role: /"role":"builder"/.test(body) ? "builder" : "voice" });
    return send.call(this, input, init);
  };
  const info = console.info;
  console.info = function (...args) {
    const text = String(args[0] ?? "");
    if (/^\[Parts\]|keep_teaching/.test(text)) watch.events.push({ at: performance.now(), kind: "log", text: text.slice(0, 80) });
    if (text === "[Speech] chunk queued" && args[1]) {
      const { aheadS, dryS, waitedS } = args[1];
      watch.events.push({ at: performance.now(), kind: "speech", aheadS, dryS, waitedS });
    }
    return info.apply(this, args);
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when = 0, ...rest) {
    const lead = Math.max(0, (when || 0) - this.context.currentTime);
    watch.audio.push({ at: performance.now() + lead * 1000, ms: (this.buffer?.duration ?? 0) * 1000 });
    return start.call(this, when, ...rest);
  };
  setInterval(() => {
    const boxes = [...document.querySelectorAll("[data-canvas-element]")].map((n) => n.getAttribute("data-canvas-element")).filter((id) => id !== "slide");
    watch.samples.push({ at: performance.now(), boxes, curtain: Boolean(document.querySelector("[data-board-curtain]")),
      slide: Boolean(document.querySelector("[data-testid=slide-viewer]")), ring: document.querySelectorAll("[data-point-ring]").length });
  }, 200);
}
/** Silences while the lesson runs, boxes that flash on and off, time behind the curtain, and points. */
function syncReport(watch) {
  if (!watch?.audio.length) return null;
  const spans = watch.audio.map((a) => [a.at, a.at + a.ms]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [from, to] of spans) {
    const last = merged.at(-1);
    if (last && from - last[1] < 250) last[1] = Math.max(last[1], to); else merged.push([from, to]);
  }
  const first = merged[0][0];
  const gaps = merged.slice(1).map(([to], i) => ({ afterS: Math.round((merged[i][1] - first) / 100) / 10, ms: Math.round(to - merged[i][1]), from: merged[i][1], to })).filter((g) => g.ms >= 2500);
  const silences = labelSilences(gaps, watch.events ?? []);
  // A box shown for under a second and then gone is a flash the learner sees as flicker.
  const runs = new Map(), flashes = [];
  watch.samples.forEach((sample) => {
    for (const id of sample.boxes) if (!runs.has(id)) runs.set(id, sample.at);
    for (const [id, since] of runs) if (!sample.boxes.includes(id)) {
      if (sample.at - since < 1000 && !sample.curtain) flashes.push({ id, ms: Math.round(sample.at - since) });
      runs.delete(id);
    }
  });
  let curtainMs = 0, points = 0, boardChanges = 0;
  watch.samples.forEach((sample, i) => {
    const before = watch.samples[i - 1];
    if (!before) return;
    if (sample.curtain) curtainMs += sample.at - before.at;
    if (sample.ring && !before.ring) points += 1;
    if (sample.boxes.join() !== before.boxes.join()) boardChanges += 1;
  });
  // Per part: the voice left when keep_teaching was answered, and the silence before the next part's voice. The answer
  // comes about KEEP_TEACHING_LEAD_S before the part's words end, so a span running on far past it means the next part
  // joined with no gap (the first version took the gap minutes later as this part's: 480 s "next voice").
  const parts = watch.caughtUp.map((at) => {
    const now = merged.findIndex(([, to]) => to >= at - 250);
    if (now < 0) return null;
    const [, end] = merged[now], next = merged[now + 1];
    const endedHere = end - at <= 12_000;
    return { leftMs: Math.round(Math.max(0, end - at)), silenceMs: endedHere && next ? Math.round(next[0] - end) : 0, joined: !endedHere };
  }).filter(Boolean);
  const spokenMs = merged.reduce((sum, [from, to]) => sum + to - from, 0);
  return { spokenS: Math.round(spokenMs / 1000), longestSilenceMs: Math.max(0, ...silences.map((g) => g.ms)), silences: silences.slice(0, 8), parts,
    flashes, curtainS: Math.round(curtainMs / 1000), points, boardChanges,
    slideBackAfterHide: watch.hideAt !== null && watch.samples.some((sample) => sample.at > watch.hideAt + 1000 && sample.slide) };
}
const getCanvas = async () => (await (await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { headers: H })).json()).canvas;
// The server sends tool calls to its own active workstation. If someone else switches it (the owner opened this app
// and added a document), the test's turns would change their canvas. So stop the moment the test workstation is not
// the active one, before and between steps, instead of writing into someone's work.
async function stopUnlessTestWorkstationActive() {
  const body = await (await fetch(`${BASE}/api/workstations`, { headers: H })).json();
  const list = Array.isArray(body) ? body : body.workstations ?? [];
  const active = list.find((w) => w.active);
  if (active?.id === WS) return;
  console.error(`STOPPED: this server's active workstation is ${active?.id ?? "none"} "${active?.name ?? ""}", not the test's ${WS}: someone is using it. Run evals on a server nobody else uses.`);
  process.exit(2);
}
await stopUnlessTestWorkstationActive();
await fetch(`${BASE}/api/workstations/${WS}`, { method: "PATCH", headers: H, body: JSON.stringify({ providerId: provider, model }) });
await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { method: "DELETE", headers: H });
const results = [];
let prev = await getCanvas();
for (const [name, phrase, check] of SET_STEPS.filter(([n]) => !only || only.split(",").includes(n))) {
  await stopUnlessTestWorkstationActive();
  const action = typeof phrase === "function" ? phrase : null;
  const { out, ms } = process.env.SPOKEN === "1" && !action ? wavFor(name, phrase) : { out: "/dev/null", ms: 0 };
  // Injected turns get no microphone at all, so voice detection can't start a turn of its own.
  const mic = process.env.SPOKEN === "1" ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${out}%noloop`] : [];
  const b = await chromium.launch({ args: [...mic, "--autoplay-policy=no-user-gesture-required"] });
  const p = await b.newPage({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });
  await shareVoiceHelper(p, BASE);
  await p.addInitScript(watchVoiceAndBoard);
  // Init scripts run in every frame, sandboxed widget frames too, where reading localStorage throws a SecurityError
  // that was counted against the model (round 4 fast runs). They only touch the top page.
  // The page keeps its conversation id in localStorage; a fresh browser per step would start a new conversation.
  if (carriedStorage) await p.addInitScript((saved) => { if (window !== window.top) return; for (const [k, v] of Object.entries(saved)) localStorage.setItem(k, v); }, carriedStorage);
  // FAST=1: the two-model turn (decision 16), a fast talker plus the chosen model building from its brief.
  // PARTS=1: talk while building (decision 11), the voice releases each part a second session builds.
  const prefs = { ...(process.env.FAST === "1" ? { fastReplies: true } : {}), ...(process.env.PARTS === "1" ? { partsMode: true } : {}) };
  if (Object.keys(prefs).length) {
    await p.addInitScript((set) => {
      if (window !== window.top) return;
      const key = "synapse-local-voice-screen";
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem(key) ?? "{}"); } catch { saved = {}; }
      localStorage.setItem(key, JSON.stringify({ ...saved, ...set }));
    }, prefs);
  }
  const errors = [], t0 = Date.now();
  p.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  const voiceLog = [], sent = [], spoken = [], caughtUp = [];
  // Time from the learner's words to the first speech request: how long the learner waits in silence.
  let turnStartedAt = null, firstSpeechAt = null;
  p.on("request", (r) => {
    if (r.url().includes("/api/conversation/stream")) { sent.push(r.postData() ?? ""); turnStartedAt ??= Date.now(); }
    if (r.url().includes("/api/workspace/scene") && (r.postData() ?? "").includes("voice_caught_up")) caughtUp.push(Date.now() - t0);
    if (r.url().includes("/v1/audio/speech")) { spoken.push(r.postData() ?? ""); if (turnStartedAt !== null) firstSpeechAt ??= Date.now(); }
  });
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 200));
    if (/voice|transcri|speech|helper|push.?to.?talk|VAD|\[Parts\]/i.test(m.text())) voiceLog.push(`${Date.now() - t0}ms ${m.text().slice(0, 140)}`);
  });
  const logStart = fs.statSync(DEV_LOG).size;
  let sync = null, m = {}, layout = null, heard = "", reply = "", failure = "", problems = [], voiceOpen = true;
  // Parts of the lesson that went on by themselves: a keep_teaching call the voice caught up with (decision 48, same
  // reply) or a kept-going turn (the fallback when a reply ends after the call), including one told the lesson did not
  // move (l9 eval: three such turns went uncounted, and the run waited 15 minutes for turns that had already run).
  // Builder requests quote the lesson prompt they build for (p13h: 27 builds), so only the voice's requests count.
  const keptGoing = () => caughtUp.length + sent.filter((body) => !body.includes('"role":"builder"') && (body.includes("go on with the lesson") || body.includes("the lesson did not move"))).length;
  try {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: /Voice mode|Resume voice/ }).click();
    const talk = p.locator("[data-voice-talk]");
    await talk.waitFor({ state: "visible", timeout: 30000 });
    await p.waitForFunction(() => !document.querySelector("[data-voice-talk]")?.hasAttribute("disabled"), null, { timeout: 30000 });
    await p.waitForTimeout(1500);
    // The learner's sentence goes straight into the turn (development hook); the reply is still spoken, so voice
    // timing and control_element are exercised. SPOKEN=1 uses the fake microphone instead (slower, flakier).
    if (action) {
      // The click's turn starts on its own a moment later; wait for its streamed reply to end.
      const turn = p.waitForResponse((r) => r.url().includes("/api/conversation/stream"), { timeout: 60000 });
      turn.catch(() => {}); // Rejected when the action fails (no quiz to click) and the browser closes; reported below.
      await action(p);
      await (await turn).finished();
    } else if (process.env.SPOKEN === "1") {
      await p.locator("body").click({ position: { x: 5, y: 5 } });
      await p.keyboard.down("Space");
      await p.waitForTimeout(ms + 400);
      await p.keyboard.up("Space");
    } else {
      await p.waitForFunction(() => typeof window.synapseTestTurn === "function", null, { timeout: 20000 });
      // A deck lesson goes on by itself; stop it after KEPT_TURNS so the step ends (development hook).
      if (process.env.SET === "4") await p.evaluate((limit) => { window.synapseTestKeptGoingLimit = limit; }, KEPT_TURNS);
      // The turn's promise holds every chained lesson reply (phase 8 decision 13), so a deck lesson's turn lasts the
      // whole lesson: awaiting it kept the deck loop below from ever running, and p13h taught 47 slides for 40 minutes
      // until the run's timeout closed the page with nothing measured. The deck step starts the turn and watches it.
      if (process.env.SET === "4" && name === "deck") await p.evaluate((text) => { void window.synapseTestTurn(text); }, phrase);
      else await p.evaluate((text) => window.synapseTestTurn(text), phrase);
    }
    // The lesson goes on by itself (decision 48), part after part in one reply, so the deck step never goes quiet: once
    // KEPT_TURNS parts went on, read the screen mid-lesson, as a learner would see it, and stop there.
    const deckStep = process.env.SET === "4" && name === "deck";
    if (deckStep) {
      // HIDE_SLIDES=1: the learner turns the slides off after the first part; they must stay off for the rest.
      let hid = process.env.HIDE_SLIDES !== "1";
      for (const until = Date.now() + 15 * 60_000; keptGoing() < KEPT_TURNS && Date.now() < until;) {
        if (!hid && keptGoing() >= 1) {
          hid = true;
          // As the app shows it: the mascot opens the navigation rail, Slides is one click there, then the rail closes.
          await p.locator("[data-testid=corner-mascot]").click();
          await p.locator("[data-testid=slides-toggle]").click();
          await p.getByRole("button", { name: "Collapse workstations" }).click();
          await p.evaluate(() => { window.synapseWatch.hideAt = performance.now(); });
        }
        await p.waitForTimeout(1000);
      }
      await p.evaluate(() => { window.synapseTestKeptGoingLimit = 0; });
    }
    // A turn that is still thinking shows no speech yet, so also wait for the tutor to be listening again.
    if (!deckStep) await p.waitForFunction(() => /Listening|unavailable/i.test(document.querySelector("[aria-live=polite].sr-only")?.textContent ?? "Listening"), null, { timeout: 240000, polling: 500 }).catch(() => {});
    await p.waitForTimeout(2500);
    if (!deckStep) await p.waitForFunction(() => !document.querySelector("[data-testid=voice-activity]") && !/Speaking/.test(document.querySelector("[aria-live=polite].sr-only")?.textContent ?? ""), null, { timeout: 240000, polling: 500 });
    await p.waitForTimeout(2500);
    voiceOpen = await p.evaluate(() => Boolean(document.querySelector("[data-voice-surface]")));
    m = await p.evaluate(measure);
    layout = await p.evaluate(scoreLayoutInPage);
    problems = await p.evaluate(() => [...document.querySelectorAll("[data-widget-error], [data-media-error]")].map((n) => n.getAttribute("data-widget-error") ?? n.getAttribute("data-media-error")));
    heard = await p.evaluate(() => document.querySelector("[aria-label=Reply] p.text-muted-foreground, [data-testid=voice-activity]")?.textContent ?? "");
    // While words are highlighted, the box holds a screen-reader copy plus the visible words; read one of them.
    reply = await p.evaluate(() => { const box = document.querySelector("[data-testid=reply-words]"); return (box?.querySelector("p.sr-only") ?? box)?.textContent?.slice(0, 400) ?? ""; });
    await p.screenshot({ path: path.join(OUT, `teach-${provider}-${model}-${name}.png`) });
    sync = syncReport(await p.evaluate(() => window.synapseWatch ?? null));
    if (KEEP_CONVERSATION) carriedStorage = await p.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
    // Every box on its own too, scrolled into view, since a grid of many boxes scrolls.
    for (const el of await p.locator("[data-canvas-element]").all()) {
      const id = await el.getAttribute("data-canvas-element");
      if (id === "slide") continue;
      await el.scrollIntoViewIfNeeded().catch(() => {});
      await el.screenshot({ path: path.join(OUT, `teach-${provider}-${model}-${name}-box-${id}.png`) }).catch(() => {});
    }
  } catch (error) { failure = String(error).slice(0, 200); }
  await b.close();
  const log = readLogSince(DEV_LOG, logStart);
  // Every turn writes server lines; an empty log means DEV_LOG names another file, and every tool and log check would pass blind.
  if (!log.trim()) failure ||= `DEV_LOG ${DEV_LOG} did not grow during the step: point it at this server's output`;
  // Phase 7: a run whose voice was refused passed with the text alone, so the timing checks measured nothing.
  const voiceStopped = log.match(/speech stopped, keeping text reply[^\n]*\n?[^\n]*/)?.[0];
  if (voiceStopped) failure ||= `the voice stopped, so sync was not measured: ${voiceStopped.replace(/\s+/g, " ").slice(0, 160)}`;
  const tools = toolsCalledInLog(log);
  // Parts the voice reached while their box was not on the board: the learner heard about a box they could not see
  // (Hydrogen p2g, 2026-12-12: eight parts released unbuilt because the builder's boards starved behind held voice changes).
  const unseenParts = voiceLog.map((line) => line.match(/\[Parts\] released \{id: ([\w-]+),.*built: false/)?.[1]).filter(Boolean);
  const cur = await getCanvas();
  const fresh = added(prev, cur);
  let passed = false;
  // Closing the page stops the deck lesson mid-reply on purpose; any other dropped reply is a failure.
  if (!(process.env.SET === "4" && name === "deck" && keptGoing() >= KEPT_TURNS)) failure ||= turnInterruption(log);
  try { passed = !failure && Boolean(check(fresh, cur, tools, { sent, reply, spoken: spoken.join(" "), voiceOpen, keptGoing: keptGoing(), sync, unseenParts })); } catch (e) { failure ||= String(e); }
  // A failed check names itself, so the row says what was expected without opening the script.
  if (!passed && !failure) failure = `check not met: ${String(check).replace(/\s+/g, " ").slice(0, 220)}`;
  const row = { step: name, passed, seconds: Math.round((Date.now() - t0) / 1000), firstSpeechMs: firstSpeechAt && turnStartedAt ? firstSpeechAt - turnStartedAt : null, tools, newBoxes: fresh.map((e) => `${e.id}:${[...new Set(types(e))].join("+")}${e.textSize ? `(${e.textSize})` : ""}`),
    problems, sync, ...(unseenParts.length ? { unseenParts } : {}), unspokenChanges: (log.match(/after a screen change nobody talked about/g) ?? []).length, unspokenAnsweredAtOnce: (log.match(/answered at once: the last screen change/g) ?? []).length, logProblems: auditDevLog(log), ...(recompiledDuring(log) ? { recompiled: true } : {}), overlaps: m.overlaps?.length ?? null, layout: layout && { ...layout, typingOnly: fresh.filter(isTypingOnlyWidget).map((e) => e.id) }, heard: heard.slice(0, 90), reply: reply.slice(0, 300), errors: errors.filter((e) => !/status of 409/.test(e)).slice(0, 3), failure, ...(heard ? {} : { voiceLog: voiceLog.slice(-8) }) };
  results.push(row);
  console.log(JSON.stringify(row));
  // The raw trace of each step, for whoever fixes the next failure: a summary row alone hides the cause (Meta-Harness,
  // arXiv 2603.28052: an optimiser given full traces beat one given scores or summaries, median 50.0 vs 34.6 / 34.9).
  const trace = path.join(OUT, "traces", `${provider}-${model}`, `${String(results.length).padStart(2, "0")}-${name}`);
  fs.mkdirSync(trace, { recursive: true });
  fs.writeFileSync(path.join(trace, "dev.log"), log);
  fs.writeFileSync(path.join(trace, "canvas.json"), JSON.stringify(cur, null, 1));
  fs.writeFileSync(path.join(trace, "turn.json"), JSON.stringify({ ...row, sent, reply, spoken, voiceOpen, keptGoing: keptGoing(), caughtUp, voiceLog }, null, 1));
  prev = cur;
  // A used-up subscription fails every later step the same way (Antigravity, 2026-12-10: 9 of 11 steps): stop, so the
  // run says why instead of scoring the model 2/11.
  const limit = row.logProblems.find((entry) => /quota|usage limit|rate.?limit|limit reached|upgrade your (?:plan|subscription)/i.test(entry.kind));
  if (limit) {
    console.error(`STOPPED: ${provider} reached its usage limit (${limit.kind.slice(0, 160)}); run again after it resets.`);
    process.exitCode = 3;
    break;
  }
}
fs.writeFileSync(path.join(OUT, `teach-${provider}-${model}.json`), JSON.stringify({ provider, model, results, final: prev }, null, 1));
const scored = results.filter((r) => r.layout);
const layoutSummary = scored.length
  ? `; layout: covered ${Math.round((scored.reduce((sum, r) => sum + r.layout.covered, 0) / scored.length) * 100)}% on average, cut off in ${scored.filter((r) => r.layout.cutOff.length).length}, NaN in ${scored.filter((r) => r.layout.nanShown.length).length}, typing-only in ${scored.filter((r) => r.layout.typingOnly.length).length} of ${scored.length} steps`
  : "";
console.log(`SUMMARY ${provider}/${model}: ${results.filter((r) => r.passed).length}/${results.length} passed${layoutSummary}`);
