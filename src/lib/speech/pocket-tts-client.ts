"use client";

/**
 * Local Pocket TTS client, ported from Synapse (`helper.ts`, `pcm.ts`, `wav.ts`).
 *
 * Talks to `voice-helper/voice-helper.py` on `127.0.0.1:18230` (see `VOICE_HELPER_PORT`), normalizes text so Pocket TTS
 * pronounces numbers/abbreviations/operators accurately, decodes streamed 16-bit PCM, and plays
 * chunks gaplessly on one Web Audio timeline (`PcmQueue`).
 */

import type { SpeechFeed } from "./split-reply-into-speech-chunks";

export const DEFAULT_VOICE_HELPER_PORT = 18230;

/**
 * The helper's port: 18230 unless `npm run dev` was started with `SYNAPSE_VOICE_HELPER_PORT`, which it hands to both
 * the helper and this page. A second checkout (an eval copy) then speaks through its own helper instead of finding
 * the port taken by the first one's, which only answers that app's address (2026-12-11).
 */
export function voiceHelperPortFrom(value: string | undefined): number {
  const port = Number(value);
  return value && Number.isInteger(port) && port > 0 && port < 65_536 ? port : DEFAULT_VOICE_HELPER_PORT;
}

export const VOICE_HELPER_PORT = voiceHelperPortFrom(process.env.NEXT_PUBLIC_SYNAPSE_VOICE_HELPER_PORT);
export const VOICE_HELPER_BASE = `http://127.0.0.1:${VOICE_HELPER_PORT}`;
export const VOICE_HELPER_VERSION = 1;
export const HELPER_SAMPLE_RATE = 24_000;
export const HELPER_STT_SAMPLE_RATE = 16_000;
export const HELPER_MAX_SPEECH_CHARS = 6_000;
export const FRAMED_SPEECH_TYPE = "application/x-synapse-speech";

export type SpeechEngineId = "pocket-tts" | "kokoro-chunked" | "kokoro-unchunked";

export const SPEECH_ENGINES: ReadonlyArray<{
  id: SpeechEngineId;
  label: string;
  detail: string;
}> = [
  { id: "pocket-tts", label: "Pocket TTS", detail: "100M · streaming" },
  { id: "kokoro-chunked", label: "Kokoro 82M (chunked)", detail: "phrase-split · low RAM" },
  { id: "kokoro-unchunked", label: "Kokoro 82M (no chunking)", detail: "full reply · 1 pass" },
];

export const DEFAULT_SPEECH_ENGINE: SpeechEngineId = "pocket-tts";

export const HELPER_VOICES = [
  "eponine", "alba", "marius", "javert", "jean", "fantine", "cosette", "azelma",
  "anna", "vera", "charles", "paul", "george", "mary", "jane", "michael", "eve",
] as const;
export const DEFAULT_HELPER_VOICE = "eponine";

export const KOKORO_VOICES = [
  "af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore",
  "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
  "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck",
  "bf_alice", "bf_emma", "bf_isabella", "bf_lily",
  "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
] as const;
export const DEFAULT_KOKORO_VOICE = "af_heart";

export function isKokoroEngine(engine?: SpeechEngineId): boolean {
  return engine === "kokoro-chunked" || engine === "kokoro-unchunked";
}

export function voicesForEngine(engine: SpeechEngineId): readonly string[] {
  return isKokoroEngine(engine) ? KOKORO_VOICES : HELPER_VOICES;
}

export function defaultVoiceForEngine(engine: SpeechEngineId): string {
  return isKokoroEngine(engine) ? DEFAULT_KOKORO_VOICE : DEFAULT_HELPER_VOICE;
}

const PROBE_TIMEOUT_MS = 2_000;
const SPEECH_TIMEOUT_MS = 60_000;
const TRANSCRIBE_TIMEOUT_MS = 30_000;
const MAX_FRAME_BYTES = 4 * 1024 * 1024;
const DRAIN_SLACK_SECONDS = 2;

export function isHelperVoice(voice: string): voice is (typeof HELPER_VOICES)[number] {
  return (HELPER_VOICES as readonly string[]).includes(voice);
}

/** Command the user runs in a terminal to start the local Pocket TTS helper for this origin. */
export function helperStartCommand(origin = "http://localhost:3000"): string {
  const clean = origin.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[A-Za-z0-9.:\[\]-]+$/.test(clean)) {
    return "uv run voice-helper/voice-helper.py --origin http://localhost:3000";
  }
  return `uv run voice-helper/voice-helper.py --origin ${clean}`;
}

export type HelperProbe =
  | { status: "ready"; version: number; stt: boolean; prepare?: boolean }
  | { status: "unreachable" };

export class VoiceHelperError extends Error {
  constructor(
    message: string,
    readonly code: "HELPER_UNREACHABLE" | "HELPER_REFUSED" | "HELPER_FAILED",
  ) {
    super(message);
    this.name = "VoiceHelperError";
  }
}

function unreachableError(origin?: string): VoiceHelperError {
  return new VoiceHelperError(
    `The voice helper is not running on this computer. Start it with: ${helperStartCommand(origin)}`,
    "HELPER_UNREACHABLE",
  );
}

function withTimeout(ms: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export async function probeVoiceHelper(
  fetchImpl: typeof fetch = fetch,
  baseUrl = VOICE_HELPER_BASE,
): Promise<HelperProbe> {
  try {
    const response = await fetchImpl(`${baseUrl}/health`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) {
      console.warn(`[VoiceHelper] /health answered ${response.status}`);
      return { status: "unreachable" };
    }
    const payload = (await response.json().catch(() => ({}))) as {
      name?: unknown;
      version?: unknown;
      stt?: unknown;
      tts?: { prepare?: boolean };
    };
    if (payload.name !== "synapse-voice-helper") {
      console.warn("[VoiceHelper] something answered on the helper port, but it is not the helper");
      return { status: "unreachable" };
    }
    const version = typeof payload.version === "number" ? payload.version : 0;
    console.info(`[VoiceHelper] answering, version=${version} stt=${Boolean(payload.stt)}`);
    return { status: "ready", version, stt: Boolean(payload.stt), ...(payload.tts?.prepare ? { prepare: true } : {}) };
  } catch (error) {
    console.warn("[VoiceHelper] did not answer. Not installed, not running, or started for another site:", error);
    return { status: "unreachable" };
  }
}

async function refusal(response: Response): Promise<VoiceHelperError> {
  const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
  const detail = typeof payload.error === "string" ? payload.error : `status ${response.status}`;
  return new VoiceHelperError(
    `The voice helper refused the request: ${detail}`,
    response.status === 403 ? "HELPER_REFUSED" : "HELPER_FAILED",
  );
}

export interface SpeechStream {
  sampleRate: number;
  chunks: AsyncIterable<Float32Array>;
}

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function numberWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred` + (n % 100 ? ` ${numberWords(n % 100)}` : "");
  if (n >= 2000 && n <= 2009) return `two thousand${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
  if (n >= 1100 && n <= 2099) {
    const rest = n % 100;
    const tail = rest === 0 ? "hundred" : rest < 10 ? `oh ${ONES[rest]}` : numberWords(rest);
    return `${numberWords(Math.floor(n / 100))} ${tail}`;
  }
  return `${ONES[Math.floor(n / 1000)]} thousand` + (n % 1000 ? ` ${numberWords(n % 1000)}` : "");
}

const SAID_AS_WORDS = new Set([
  "NET", "NASA", "GIF", "JPEG", "JSON", "YAML", "RAM", "ROM", "ASCII", "NATO", "LAN", "WAN", "PIN", "SIM",
  "RADAR", "LASER", "SCUBA", "OK",
  "NOT", "ALL", "AND", "THE", "YOU", "CAN", "NO", "YES", "NOW", "ONE", "TWO", "ANY", "ONLY", "MUST",
  "NEVER", "DO", "DONT", "WILL", "ARE", "IS", "IT", "OR", "IF", "AT", "TO", "IN", "ON", "OF", "BE", "WE",
  "HE", "SO", "MY", "UP", "GO", "AN", "AS", "BY", "ME", "WHY", "HOW", "WHAT", "THIS", "THAT", "BUT",
  "FOR", "WITH", "NEW", "OUT", "OFF", "TRUE", "FALSE", "STOP", "NOTE", "TIP", "KEY", "VERY", "MORE", "MOST",
  "BIG", "BAD", "END", "TOP", "ADD", "USE", "GET", "SET", "LOW", "ODD", "SUM", "MAX", "MIN",
]);

const LIVE_BEFORE =
  "demo|demos|demonstration|session|sessions|stream|streams|streaming|broadcast|event|events|show|shows|" +
  "music|audience|feed|update|updates|data|chat|lecture|lesson|class|wire|coverage|performance|recording|video|" +
  "version|site|server|preview|reload|example|action|view|results?|score|scores|counter|mode|translation|captions?";
const LIVE_ADJECTIVE = new RegExp(
  `\\b(?:((?:go|goes|going|went|gone|is|are|was|were)(?:\\s+now)?)\\s+(live)\\b(?!\\s+(?:in|with|by|for|here|there|together|alone|longer|near|off|under|alongside|among|inside|within|underground|abroad|apart|beside|to)\\b)|(live)(?=\\s+(?:${LIVE_BEFORE})\\b)|(live)(?=stream))`,
  "gi",
);
const lyve = (word: string) => (word[0] === "L" ? "Lyve" : "lyve");
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
/**
 * Short forms read out in full. Measured with Pocket TTS 4.0.1 and Parakeet (phase 7 chunk 5): "Fig." came back as
 * "Figon" and "vs." dropped the next word in some takes.
 */
const SHORT_FORMS: Record<string, string> = {
  "vs.": "versus", "etc.": "et cetera", "fig.": "figure", "cf.": "compare", "approx.": "about", "eq.": "equation",
};
const SHORT_FORM = /(?<![\w.])(vs\.|etc\.|fig\.|cf\.|approx\.|eq\.)(?=[\s,;:)]|$)/gi;
/**
 * Unit symbols after a number, read as words: 4.0.1 dropped the "h" of "km/h" and read "0.2 s" as "0.2 Z". One-letter
 * units need a space after the number, so "1990s" and "2x" are left alone.
 */
const UNITS: Record<string, string> = {
  "km/h": "kilometres per hour", "m/s": "metres per second", mph: "miles per hour",
  ms: "milliseconds", min: "minutes", px: "pixels", km: "kilometres", cm: "centimetres", mm: "millimetres",
  kg: "kilograms", mg: "milligrams", s: "seconds", h: "hours", m: "metres", g: "grams",
  Hz: "hertz", kHz: "kilohertz", MHz: "megahertz", GHz: "gigahertz", KB: "kilobytes", MB: "megabytes", GB: "gigabytes", TB: "terabytes",
};
const UNIT_AFTER_NUMBER = /(\d(?:[\d,]*\d)?(?:\.\d+)?)(?:\s?(km\/h|m\/s|mph|ms|min|px|km|cm|mm|kg|mg|kHz|MHz|GHz|Hz|KB|MB|GB|TB)|\s(s|h|m|g))\b(?!\/)/g;
const ROMAN_NUMERAL = /^(?:X{0,2}(?:IX|IV|V?I{0,3}))$/;

/**
 * Letters said one by one, with spaces: measured on 4.0.1, "H T T P" and "M L" came back right every time, while
 * "H, T, T, P" paused after each letter and "M.L., U.I." ran together ("MLNUI").
 */
function spellLetters(word: string): string {
  return SAID_AS_WORDS.has(word) || ROMAN_NUMERAL.test(word) || (word.length > 3 && /[AEIOU]/.test(word))
    ? word
    : word.split("").join(" ");
}

/** Normalizes numbers, dates, operators, initials, and curly quotes so Pocket TTS speaks them clearly. */
export function prepareForPocket(text: string): string {
  return text
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(LIVE_ADJECTIVE, (whole, before?: string, after?: string, noun?: string, stream?: string) =>
      before && after ? `${before} ${lyve(after)}` : lyve(noun ?? stream ?? whole),
    )
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (whole, year: string, month: string, day: string) =>
      MONTHS[Number(month) - 1] && Number(day) >= 1 && Number(day) <= 31
        ? `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`
        : whole,
    )
    .replace(/(?<![\d.:=+*/^-]\s?)\b(\d+)\s?[-–]\s?(\d+)\b(?!\s?[=+*/^.:-])/g, "$1 to $2")
    .replace(/(\d)\s?%/g, "$1 percent")
    .replace(/\be\.g\.,?/gi, "for example")
    .replace(/\bi\.e\.,?/gi, "that is")
    .replace(SHORT_FORM, (short: string, _found: string, at: number, whole: string) =>
      // A short form that ends the sentence keeps its full stop.
      `${SHORT_FORMS[short.toLowerCase()]}${/^(?:\s+[A-Z]|\s*$)/.test(whole.slice(at + short.length)) ? "." : ""}`,
    )
    .replace(/\s+&\s+/g, " and ")
    .replace(/\bO\(\s*([^()]{1,30}?)\s*\)/g, "big O of $1")
    .replace(/(?<![\w.])([a-zA-Z])\(\s*([^()]{1,30}?)\s*\)/g, "$1 of $2")
    // Measured: 4.0.1 skips a short aside in brackets, "(ML)" in every take; said between commas it is kept.
    .replace(/\s+\(([^()]{1,80})\)(\s*[.,;:!?])?/g, (_whole, aside: string, after?: string) => `, ${aside}${after?.trim() || ","}`)
    .replace(UNIT_AFTER_NUMBER, (_whole, number: string, unit?: string, single?: string) => `${number} ${UNITS[unit ?? single ?? ""]}`)
    // A fraction is "over"; two numbers with a two-digit side are a date or a ratio ("12/25", "24/7"), kept (review).
    .replace(/(?<![\w/])([a-z]|\d+(?:\.\d+)?)\s?\/\s?([a-z]|\d+(?:\.\d+)?)(?![\w/])/g, (whole: string, top: string, bottom: string) =>
      /^\d/.test(top) && /^\d/.test(bottom) && (/^\d{2}/.test(top) || /^\d{2}/.test(bottom)) ? whole : `${top} over ${bottom}`)
    .replace(/\b(?:[A-Za-z]\.){2,}/g, (initials: string, at: number, whole: string) =>
      `${initials.replace(/\./g, "").toUpperCase()}${/^(?:\s+[A-Z]|\s*$)/.test(whole.slice(at + initials.length)) ? ". " : " "}`,
    )
    .replace(/(?<=[A-Za-z0-9])\.(?=[A-Za-z])/g, " dot ")
    .replace(/\bdot ([b-df-hj-np-tv-xz]{2,4})\b/g, (_match, ending: string) => `dot ${ending.toUpperCase()}`)
    .replace(/\s*!==?\s*/g, " is not equal to ")
    .replace(/\s*>=\s*/g, " is greater than or equal to ")
    .replace(/\s*<=\s*/g, " is less than or equal to ")
    .replace(/\s*=>\s*/g, " arrow ")
    .replace(/\s*={2,3}\s*/g, " equals ")
    .replace(/\s*=\s*/g, " equals ")
    .replace(/ > /g, " is greater than ")
    .replace(/ < /g, " is less than ")
    .replace(/\b([A-Z]{2,5})(s?)\b(?!'[A-Za-z])/g, (_whole, word: string, plural: string) => {
      const said = spellLetters(word);
      // Measured: "G P U's" came back as GPUs, "G P U s" as GPUS (the s said as a letter).
      return `${said}${plural && said !== word ? "'s" : plural}`;
    })
    .replace(/ {2,}/g, " ")
    // A symbol said as a word leaves a space before the next comma ("total, =, two" → "total, equals , two").
    .replace(/ +([,;:!?])/g, "$1")
    .trim()
    .replace(/(?<![\d.,:/$£€])\b(?:0|[1-9]\d{0,3})\b(?![.,:/]\d)/g, (digits) => numberWords(Number(digits)));
}

/** Signed 16-bit little-endian PCM bytes to floats in [-1, 1). */
export function pcm16ToFloat32(bytes: Uint8Array): Float32Array {
  const samples = new Float32Array(bytes.length >> 1);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < samples.length; index++) {
    samples[index] = view.getInt16(index * 2, true) / 32768;
  }
  return samples;
}

/** Streams float chunks from a raw PCM response body, carrying any odd byte across network chunks. */
export async function* readPcm16(body: ReadableStream<Uint8Array>): AsyncGenerator<Float32Array> {
  const reader = body.getReader();
  let carry: Uint8Array | null = null;
  let ended = false;
  try {
    for (;;) {
      // A failed read (the request was stopped) leaves nothing to cancel.
      const { done, value } = await reader.read().catch((error: unknown) => {
        ended = true;
        throw error;
      });
      if (done) {
        ended = true;
        return;
      }
      if (!value || value.length === 0) continue;
      let bytes = value;
      if (carry) {
        bytes = new Uint8Array(carry.length + value.length);
        bytes.set(carry);
        bytes.set(value, carry.length);
        carry = null;
      }
      const even = bytes.length & ~1;
      if (even < bytes.length) carry = bytes.slice(even);
      if (even > 0) yield pcm16ToFloat32(bytes.subarray(0, even));
    }
  } finally {
    await stopReading(reader, ended);
  }
}

/** Reads framed speech (`M` unit marks and `A` PCM audio frames) from the voice helper. */
export async function* readSpeechFrames(
  body: ReadableStream<Uint8Array>,
  onUnit?: (unit: number) => void,
): AsyncGenerator<Float32Array> {
  const reader = body.getReader();
  let buffer = new Uint8Array(0);
  let ended = false;
  try {
    for (;;) {
      // A failed read (the request was stopped) leaves nothing to cancel.
      const { done, value } = await reader.read().catch((error: unknown) => {
        ended = true;
        throw error;
      });
      if (done) {
        ended = true;
        break;
      }
      if (!value || value.length === 0) continue;
      const joined = new Uint8Array(buffer.length + value.length);
      joined.set(buffer);
      joined.set(value, buffer.length);
      buffer = joined;
      let at = 0;
      while (buffer.length - at >= 5) {
        const kind = buffer[at];
        const length = new DataView(buffer.buffer, buffer.byteOffset + at + 1, 4).getUint32(0);
        if (length > MAX_FRAME_BYTES || (kind !== 0x4d && kind !== 0x41)) {
          throw new Error(`The voice helper sent a broken speech frame (kind ${kind}, ${length} bytes).`);
        }
        if (buffer.length - at - 5 < length) break;
        const payload = buffer.subarray(at + 5, at + 5 + length);
        at += 5 + length;
        if (kind === 0x4d) {
          if (length !== 4) throw new Error("The voice helper sent a broken unit mark.");
          onUnit?.(new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0));
        } else if (length >= 2) {
          yield pcm16ToFloat32(payload.slice(0, length & ~1));
        }
      }
      buffer = buffer.slice(at);
    }
    if (buffer.length > 0) throw new Error("The voice helper stream ended in the middle of a frame.");
  } finally {
    await stopReading(reader, ended);
  }
}

/**
 * Lets go of a speech body. Stopped before its end (the learner talked over it, chunk 34), the body is cancelled, so
 * the helper stops making audio nobody will hear and is free for the next words at once.
 */
async function stopReading(reader: ReadableStreamDefaultReader<Uint8Array>, ended: boolean): Promise<void> {
  if (!ended) await reader.cancel().catch((error: unknown) => console.warn("[VoiceHelper] could not cancel dropped speech", error));
  reader.releaseLock();
}

export function sampleRateOf(response: Response, fallback: number): number {
  const declared = Number.parseInt(response.headers.get("X-Sample-Rate") ?? "", 10);
  return Number.isFinite(declared) && declared >= 8_000 && declared <= 96_000 ? declared : fallback;
}

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Schedules streamed float PCM chunks sequentially on one Web Audio timeline and stops immediately on barge-in. */
export class PcmQueue {
  private context: AudioContext | null = null;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private nextStart = 0;

  private audio(): AudioContext | null {
    if (!this.context || this.context.state === "closed") {
      const Ctor = audioContextCtor();
      if (!Ctor) return null;
      try {
        this.context = new Ctor();
      } catch (error) {
        console.warn("[PcmQueue] could not create an AudioContext:", error);
        return null;
      }
    }
    if (this.context.state === "suspended") {
      void this.context.resume().catch((error: unknown) => {
        console.warn("[PcmQueue] the audio context would not resume:", error);
      });
    }
    return this.context;
  }

  get available(): boolean {
    return this.audio() !== null;
  }

  get playing(): boolean {
    return this.sources.size > 0;
  }

  get remainingSeconds(): number {
    const context = this.context;
    return context ? Math.max(0, this.nextStart - context.currentTime) : 0;
  }

  get currentTime(): number {
    return this.context?.currentTime ?? 0;
  }

  get scheduledEnd(): number {
    return this.nextStart;
  }

  enqueue(samples: Float32Array, sampleRate: number): boolean {
    if (samples.length === 0) return true;
    const context = this.audio();
    if (!context) return false;
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const startAt = Math.max(context.currentTime + 0.02, this.nextStart);
    source.start(startAt);
    this.nextStart = startAt + buffer.duration;
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
    };
    return true;
  }

  async drained(signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + (this.remainingSeconds + DRAIN_SLACK_SECONDS) * 1000;
    while (!signal?.aborted && this.playing && this.remainingSeconds > 0) {
      if (Date.now() > deadline) {
        console.warn("[PcmQueue] playback never finished; the audio context is", this.context?.state);
        this.stop();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }

  stop(): void {
    this.nextStart = 0;
    for (const source of this.sources) {
      try {
        source.onended = null;
        source.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources.clear();
  }

  close(): void {
    this.stop();
    const context = this.context;
    this.context = null;
    if (context && context.state !== "closed") {
      void context.close().catch((error: unknown) => console.warn("[PcmQueue] could not close the audio context:", error));
    }
  }
}

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const write = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, samples.length * 2, true);

  const pcm = new Int16Array(new ArrayBuffer(samples.length * 2));
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return new Blob([header, pcm], { type: "audio/wav" });
}

export interface HelperSpeechOptions {
  engine?: SpeechEngineId;
  voice?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  origin?: string;
  units?: readonly string[];
  onUnit?: (unit: number) => void;
}

/** Streams synthesized PCM audio from the local voice helper (Pocket TTS or Kokoro-82M). */
export async function helperSpeechStream(text: string, options: HelperSpeechOptions = {}): Promise<SpeechStream> {
  const format = (part: string) =>
    isKokoroEngine(options.engine)
      ? part.replace(/[\u2018\u2019\u02BC]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, " ").trim()
      : prepareForPocket(part);
  const prepared = options.units?.map(format).filter((unit) => unit.trim());
  const spoken = prepared ? prepared.join(" ") : format(text);
  const input = spoken.slice(0, HELPER_MAX_SPEECH_CHARS);
  if (input.length < spoken.length) {
    console.warn("[VoiceHelper] speech cut to the helper limit", { chars: spoken.length, kept: input.length });
  }
  const units = prepared && prepared.length === options.units?.length && input.length === spoken.length ? prepared : undefined;
  const baseUrl = options.baseUrl ?? VOICE_HELPER_BASE;

  let response: Response;
  const headers = new AbortController();
  const timer = setTimeout(
    () => headers.abort(new DOMException("The voice helper took too long to answer.", "TimeoutError")),
    SPEECH_TIMEOUT_MS,
  );
  try {
    response = await (options.fetchImpl ?? fetch)(`${baseUrl}/v1/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        input,
        voice: options.voice ?? defaultVoiceForEngine(options.engine ?? DEFAULT_SPEECH_ENGINE),
        ...(options.engine ? { engine: options.engine } : {}),
        ...(units ? { units } : {}),
      }),
      signal: options.signal ? AbortSignal.any([options.signal, headers.signal]) : headers.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw unreachableError(options.origin);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok || !response.body) throw await refusal(response);
  const framed = (response.headers.get("Content-Type") ?? "").includes(FRAMED_SPEECH_TYPE);
  return {
    sampleRate: sampleRateOf(response, HELPER_SAMPLE_RATE),
    chunks: framed ? readSpeechFrames(response.body, options.onUnit) : readPcm16(response.body),
  };
}

/** Collects an entire `SpeechStream` into one Float32Array buffer. */
export async function collectSpeech(stream: SpeechStream): Promise<{ samples: Float32Array; sampleRate: number }> {
  const parts: Float32Array[] = [];
  let length = 0;
  for await (const chunk of stream.chunks) {
    parts.push(chunk);
    length += chunk.length;
  }
  const samples = new Float32Array(length);
  let offset = 0;
  for (const part of parts) {
    samples.set(part, offset);
    offset += part.length;
  }
  return { samples, sampleRate: stream.sampleRate };
}

/** Transcribes a 16 kHz mono Float32Array utterance via the local helper's Parakeet endpoint. */
export async function helperTranscribe(
  audio: Float32Array,
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch; baseUrl?: string; origin?: string } = {},
): Promise<string> {
  const baseUrl = options.baseUrl ?? VOICE_HELPER_BASE;
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(`${baseUrl}/v1/audio/transcriptions`, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: encodeWav(audio, HELPER_STT_SAMPLE_RATE),
      signal: withTimeout(TRANSCRIBE_TIMEOUT_MS, options.signal),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw unreachableError(options.origin);
  }
  if (!response.ok) throw await refusal(response);
  const payload = (await response.json().catch(() => ({}))) as { text?: unknown };
  return typeof payload.text === "string" ? payload.text.trim() : "";
}

export interface SpeakChunksOptions {
  voice?: string;
  signal?: AbortSignal;
  queue?: PcmQueue;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  origin?: string;
  onFirstAudio?: () => void;
}

export interface SpeakChunksResult {
  chunksSpoken: number;
  stopped: boolean;
}

async function playChunkSource(
  nextChunk: () => Promise<string | null>,
  options: SpeakChunksOptions = {},
): Promise<SpeakChunksResult> {
  const queue = options.queue ?? new PcmQueue();
  if (!queue.available) {
    throw new VoiceHelperError("This browser cannot play streamed audio.", "HELPER_FAILED");
  }

  let chunksSpoken = 0;
  let started = false;
  const { signal } = options;

  try {
    for (;;) {
      if (signal?.aborted) {
        queue.stop();
        return { chunksSpoken, stopped: true };
      }
      const text = await nextChunk();
      if (text === null) break;
      if (!text.trim()) continue;

      const stream = await helperSpeechStream(text, {
        voice: options.voice,
        signal,
        fetchImpl: options.fetchImpl,
        baseUrl: options.baseUrl,
        origin: options.origin,
      });

      for await (const samples of stream.chunks) {
        if (signal?.aborted) {
          queue.stop();
          return { chunksSpoken, stopped: true };
        }
        queue.enqueue(samples, stream.sampleRate);
        if (!started) {
          started = true;
          options.onFirstAudio?.();
        }
      }
      chunksSpoken += 1;
    }

    await queue.drained(signal);
    if (signal?.aborted) {
      queue.stop();
      return { chunksSpoken, stopped: true };
    }
    return { chunksSpoken, stopped: false };
  } catch (error) {
    if (signal?.aborted && isAbortError(error)) {
      queue.stop();
      return { chunksSpoken, stopped: true };
    }
    queue.stop();
    throw error;
  }
}

/** Speaks a fixed list of text chunks in order through Pocket TTS onto one `PcmQueue`. */
export function speakChunksWithPocketTts(
  chunks: readonly string[],
  options: SpeakChunksOptions = {},
): Promise<SpeakChunksResult> {
  let index = 0;
  return playChunkSource(async () => (index < chunks.length ? chunks[index++] : null), options);
}

/** Speaks a streaming `SpeechFeed` in order as sentences arrive, stopping immediately if `signal` aborts. */
export function speakSpeechFeedWithPocketTts(
  feed: SpeechFeed,
  options: SpeakChunksOptions = {},
): Promise<SpeakChunksResult> {
  return playChunkSource(async () => {
    for (;;) {
      if (options.signal?.aborted) return null;
      const next = feed.take();
      if (next) return next;
      if (feed.done) return null;
      await feed.next(options.signal);
    }
  }, options);
}
