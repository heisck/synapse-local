import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const HELPER = path.resolve(process.cwd(), "voice-helper/voice-helper.py");
const hasPython = spawnSync("python3", ["--version"]).status === 0;

/** Starts the helper's real request handler (stdlib only, no models) and prints the status for each Origin. */
const CHECK = `
import importlib.util, sys, threading, urllib.request, urllib.error
spec = importlib.util.spec_from_file_location("vh", sys.argv[1]); vh = importlib.util.module_from_spec(spec); spec.loader.exec_module(vh)
H = vh.Handler; H.origins = frozenset({"http://127.0.0.1:3000"}); H.health = {"ok": True}
srv = vh.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_address[1]}/health"
for origin in ("", "http://127.0.0.1:3000", "https://evil.example"):
    req = urllib.request.Request(url, headers={"Origin": origin} if origin else {})
    try: code = urllib.request.urlopen(req).status
    except urllib.error.HTTPError as e: code = e.code
    print(f"{origin or 'none'} {code}")
srv.shutdown()
`;

/**
 * Starts the real server with a fake speaker and transcriber (no models), sends each request and prints
 * `name status body-or-bytes` per line, so the test sees how every limit answers.
 */
const LIMITS = `
import importlib.util, io, json, sys, threading, urllib.request, urllib.error, wave
spec = importlib.util.spec_from_file_location("vh", sys.argv[1]); vh = importlib.util.module_from_spec(spec); spec.loader.exec_module(vh)
def speak(text, voice, stop, engine): yield b"\\x01\\x02" * len(text)
def transcribe(pcm):
    if len(pcm) == 2: raise RuntimeError("model crashed")
    return f"heard {len(pcm)} bytes"
try: vh.build_server(["not an origin"], speak, transcribe, {}, port=0); print("no-origin accepted")
except ValueError: print("no-origin refused")
def serve(t):
    srv = vh.build_server(["http://127.0.0.1:3000"], speak, t, {"ok": True}, port=0)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"
def wav(rate=16000, frames=b"\\x00\\x00" * 8):
    out = io.BytesIO()
    with wave.open(out, "wb") as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(frames)
    return out.getvalue()
def post(name, base, path, body, kind="application/json"):
    req = urllib.request.Request(base + path, data=body, method="POST", headers={"Origin": "http://127.0.0.1:3000", "Content-Type": kind})
    try:
        res = urllib.request.urlopen(req); data = res.read()
        shown = data.decode() if res.headers["Content-Type"] == "application/json" else data.hex()
        print(name, res.status, shown)
    except urllib.error.HTTPError as e: print(name, e.code, json.loads(e.read())["error"])
def cancelled(*args): raise BrokenPipeError()
partial = object.__new__(vh.Handler)
partial.transcribe = transcribe
partial._content_type = lambda: "audio/wav"
partial._body = lambda limit: wav()
partial._json = cancelled
partial._transcription()
assert partial.close_connection
srv, base = serve(transcribe)
post("speech", base, "/v1/audio/speech", json.dumps({"input": "hi"}).encode())
post("units", base, "/v1/audio/speech", json.dumps({"input": "a b", "units": ["a", "b"]}).encode())
post("not-json-type", base, "/v1/audio/speech", b"{}", "text/plain")
post("not-json", base, "/v1/audio/speech", b"{oops")
post("huge-body", base, "/v1/audio/speech", b" " * (32 * 1024 + 1))
post("long-input", base, "/v1/audio/speech", json.dumps({"input": "a" * 6001}).encode())
post("bad-engine", base, "/v1/audio/speech", json.dumps({"input": "hi", "engine": "x"}).encode())
post("bad-pace", base, "/v1/audio/speech", json.dumps({"input": "hi", "pace": []}).encode())
post("bad-voice", base, "/v1/audio/speech", json.dumps({"input": "hi", "voice": "x"}).encode())
post("bad-units", base, "/v1/audio/speech", json.dumps({"input": "hi", "units": []}).encode())
post("wav", base, "/v1/audio/transcriptions", wav(), "audio/wav")
post("wav-44k", base, "/v1/audio/transcriptions", wav(44100), "audio/wav")
post("not-wav", base, "/v1/audio/transcriptions", b"RIFF....", "audio/wav")
post("wav-type", base, "/v1/audio/transcriptions", wav(), "audio/ogg")
post("stt-crash", base, "/v1/audio/transcriptions", wav(frames=b"\\x00\\x00"), "audio/wav")
post("unknown-path", base, "/v1/other", b"{}")
srv.shutdown()
srv, base = serve(None)
post("no-stt", base, "/v1/audio/transcriptions", wav(), "audio/wav")
srv.shutdown()
`;

describe.skipIf(!hasPython)("voice-helper.py request handler", () => {
  it("answers only the app's own origin and refuses a request with no Origin, which only a local program sends", () => {
    const run = spawnSync("python3", ["-I", "-c", CHECK, HELPER], { encoding: "utf8", timeout: 20_000 });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trim().split("\n").filter((line) => !line.startsWith("[VoiceHelper]"))).toEqual(["none 403", "http://127.0.0.1:3000 200", "https://evil.example 403"]);
  });

  it("answers each malformed or oversized request with its own status and a clear error, and serves good ones", () => {
    const run = spawnSync("python3", ["-I", "-c", LIMITS, HELPER], { encoding: "utf8", timeout: 20_000 });
    expect(run.status, run.stderr).toBe(0);
    const lines = run.stdout.trim().split("\n").filter((line) => !line.startsWith("[VoiceHelper]"));
    expect(lines).toEqual([
      "no-origin refused",
      "speech 200 01020102",
      // Each unit: a mark frame (M, 4-byte length, unit index), then its audio frame (A, length, PCM).
      `units 200 ${["4d 00000004 00000000", "41 00000002 0102", "4d 00000004 00000001", "41 00000002 0102"].join("").replaceAll(" ", "")}`,
      "not-json-type 415 Send the request as application/json.",
      "not-json 400 The body is not JSON.",
      "huge-body 413 The body is larger than 32768 bytes.",
      "long-input 413 `input` is longer than 6000 characters.",
      "bad-engine 400 Unknown engine 'x'.",
      "bad-pace 400 Unknown speech pace.",
      "bad-voice 400 Unknown voice 'x' for pocket-tts.",
      "bad-units 400 `units` must be 1 to 64 non-empty texts.",
      'wav 200 {"text": "heard 16 bytes"}',
      "wav-44k 400 expected 16 kHz mono 16 bit, got 44100 Hz, 1 channel(s), 16 bit",
      expect.stringMatching(/^not-wav 400 not a readable WAV file/),
      "wav-type 415 Send the recording as audio/wav.",
      "stt-crash 500 Recognition failed on this computer.",
      "unknown-path 404 not found",
      "no-stt 503 Recognition is not loaded in this helper.",
    ]);
  });

  it("stops once the launcher's stdin pipe closes, so a killed launcher leaves no helper behind", async () => {
    const WATCH = `
import importlib.util, sys, time
spec = importlib.util.spec_from_file_location("vh", sys.argv[1]); vh = importlib.util.module_from_spec(spec); spec.loader.exec_module(vh)
vh.exit_when_stdin_closes(); print("watching", flush=True); time.sleep(30); sys.exit(3)
`;
    const child = spawn("python3", ["-I", "-c", WATCH, HELPER], { stdio: ["pipe", "pipe", "inherit"] });
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    let out = "";
    await new Promise<void>((resolve) => child.stdout.on("data", (chunk) => { out += chunk; if (out.includes("watching")) resolve(); }));
    child.stdin.end();
    expect(await exited).toBe(0);
    expect(out).toContain("the launcher has gone");
  }, 20_000);
});
