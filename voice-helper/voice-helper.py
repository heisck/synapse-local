# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = [
#   # Named directly so the CPU index below applies: uv honours `sources` for
#   # direct dependencies only, and as a transitive one torch resolved to the
#   # CUDA build, several GB of NVIDIA libraries a CPU helper never touches.
#   "torch>=2.5",
#   # 3.2.0 or later: `generate_audio_stream(stop=...)` first shipped there,
#   # and it is what stops generation the moment the page hangs up.
#   "pocket-tts==3.3.0",
#   "onnx-asr[cpu,hub]==0.12.0",
#   "kokoro-onnx>=0.4.9",
#   "numpy>=2",
# ]
#
# [tool.uv.sources]
# torch = { index = "pytorch-cpu" }
#
# [[tool.uv.index]]
# name = "pytorch-cpu"
# url = "https://download.pytorch.org/whl/cpu"
# explicit = true
# ///
"""Local Pocket TTS, Kokoro-82M, and speech recognition helper for Synapse Local.

Run with uv, which fetches Python and every dependency on first use:

    uv run voice-helper/voice-helper.py --origin http://localhost:3000

Pass `--stt-model none` to load TTS only without downloading Parakeet.
It listens on 127.0.0.1 only, answers only the origins it is started with, and
serves three endpoints:

    GET  /health                    what is loaded, engines, and helper version
    POST /v1/audio/speech           {"input": text, "voice": name, "engine": ...} ->
                                    raw PCM s16le mono, streamed as it is generated.
                                    With "units": [text, ...], frames marks + audio.
    POST /v1/audio/transcriptions   a 16 kHz mono 16 bit WAV -> {"text": ...}
"""

from __future__ import annotations

import argparse
import inspect
import io
import json
import os
import re
import resource
import sys
import threading
import time
import urllib.request
import wave
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

VERSION = 1
DEFAULT_PORT = 18230
TTS_SAMPLE_RATE = 24_000
STT_SAMPLE_RATE = 16_000

MAX_SPEECH_CHARS = 6_000
MAX_JSON_BYTES = 32 * 1024
MAX_WAV_BYTES = 4 * 1024 * 1024

VOICES = (
    "alba", "marius", "javert", "jean", "fantine", "cosette", "eponine", "azelma",
    "anna", "vera", "charles", "paul", "george", "mary", "jane", "michael", "eve",
)
DEFAULT_VOICE = "eponine"

KOKORO_VOICES = (
    "af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore",
    "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
    "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck",
    "bf_alice", "bf_emma", "bf_isabella", "bf_lily",
    "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
)
DEFAULT_KOKORO_VOICE = "af_heart"

ENGINES = ("pocket-tts", "kokoro-chunked", "kokoro-unchunked")
DEFAULT_ENGINE = "pocket-tts"

KOKORO_MODEL_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx"
)
KOKORO_VOICES_URL = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin"
)
DEFAULT_KOKORO_CACHE = Path.home() / ".cache" / "synapse-voice-helper" / "kokoro"
KOKORO_STREAM_SLICE_SAMPLES = TTS_SAMPLE_RATE // 5  # 200 ms slices
KOKORO_CHUNK_TARGET_CHARS = 180

FRAMED_CONTENT_TYPE = "application/x-synapse-speech"
MAX_UNITS = 64


def frame(kind: bytes, payload: bytes) -> bytes:
    return kind + len(payload).to_bytes(4, "big") + payload


SpeakFn = Callable[[str, str, threading.Event, str], Iterator[bytes]]
TranscribeFn = Callable[[bytes], str]


def log(message: str) -> None:
    print(f"[VoiceHelper] {message}", flush=True)


def memory_mb() -> tuple[int, int]:
    """Current RSS and peak RSS in MiB (Linux /proc fallback to ru_maxrss)."""
    peak_mb = int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024)
    rss_mb = peak_mb
    try:
        for line in Path("/proc/self/status").read_text(encoding="utf-8").splitlines():
            if line.startswith("VmRSS:"):
                rss_mb = int(line.split()[1]) // 1024
                break
    except OSError:
        pass
    return rss_mb, peak_mb


def normalise_origin(value: str) -> str | None:
    """`scheme://host[:port]`, or None when it is not a plain web origin."""
    parts = urlsplit(value.strip().rstrip("/"))
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    if parts.path or parts.query or parts.fragment or parts.username or parts.password:
        return None
    return f"{parts.scheme}://{parts.netloc.lower()}"


def read_wav_pcm16_mono_16k(data: bytes) -> bytes:
    """The PCM frames of a 16 kHz mono 16-bit WAV, refusing any other shape."""
    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or wav.getframerate() != STT_SAMPLE_RATE:
                raise ValueError(
                    f"expected 16 kHz mono 16 bit, got {wav.getframerate()} Hz, "
                    f"{wav.getnchannels()} channel(s), {wav.getsampwidth() * 8} bit"
                )
            return wav.readframes(wav.getnframes())
    except (wave.Error, EOFError) as error:
        raise ValueError(f"not a readable WAV file: {error}") from error


class Handler(BaseHTTPRequestHandler):
    server_version = f"SynapseVoiceHelper/{VERSION}"
    protocol_version = "HTTP/1.1"
    origins: frozenset[str] = frozenset()
    speak: SpeakFn
    transcribe: TranscribeFn | None
    health: dict

    def log_message(self, format: str, *args) -> None:  # noqa: A002 - stdlib signature
        log(f"{self.address_string()} {format % args}")

    def _origin_allowed(self) -> bool:
        origin = self.headers.get("Origin")
        return origin is None or self._known(origin)

    def _known(self, origin: str) -> bool:
        return normalise_origin(origin) in self.origins

    def _cors_headers(self) -> None:
        origin = self.headers.get("Origin")
        if origin and self._known(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Expose-Headers", "X-Sample-Rate")

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        if status >= 400:
            self.close_connection = True
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def _refuse_origin(self) -> bool:
        if self._origin_allowed():
            return False
        log(f"refused a request from origin {self.headers.get('Origin')!r}; started for {sorted(self.origins)}")
        self._json(403, {"error": "This helper was not started for this site."})
        return True

    def do_OPTIONS(self) -> None:  # noqa: N802 - stdlib naming
        if self._refuse_origin():
            return
        self.send_response(204)
        self._cors_headers()
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if self._refuse_origin():
            return
        if self.path == "/health":
            self._json(200, self.health)
            return
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self._refuse_origin():
            return
        if self.path == "/v1/audio/speech":
            self._speech()
        elif self.path == "/v1/audio/transcriptions":
            self._transcription()
        else:
            self._json(404, {"error": "not found"})

    def _body(self, limit: int) -> bytes | None:
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._json(411, {"error": "Content-Length is required."})
            return None
        if length < 0 or length > limit:
            self._json(413, {"error": f"The body is larger than {limit} bytes."})
            return None
        return self.rfile.read(length)

    def _content_type(self) -> str:
        return (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()

    def _speech(self) -> None:
        if self._content_type() != "application/json":
            self._json(415, {"error": "Send the request as application/json."})
            return
        raw = self._body(MAX_JSON_BYTES)
        if raw is None:
            return
        try:
            request = json.loads(raw)
        except json.JSONDecodeError:
            self._json(400, {"error": "The body is not JSON."})
            return
        if not isinstance(request, dict):
            self._json(400, {"error": "The JSON body must be an object."})
            return

        engine = request.get("engine", DEFAULT_ENGINE)
        if engine not in ENGINES:
            self._json(400, {"error": f"Unknown engine {engine!r}.", "engines": list(ENGINES)})
            return

        text = request.get("input")
        default_voice = DEFAULT_VOICE if engine == "pocket-tts" else DEFAULT_KOKORO_VOICE
        voice = request.get("voice", default_voice)
        units = request.get("units")
        if not isinstance(text, str) or not text.strip():
            self._json(400, {"error": "`input` must be non-empty text."})
            return
        if units is not None and (
            not isinstance(units, list) or not 0 < len(units) <= MAX_UNITS
            or not all(isinstance(unit, str) and unit.strip() for unit in units)
        ):
            self._json(400, {"error": f"`units` must be 1 to {MAX_UNITS} non-empty texts."})
            return
        if len(text) > MAX_SPEECH_CHARS or (units and sum(len(unit) for unit in units) > MAX_SPEECH_CHARS):
            self._json(413, {"error": f"`input` is longer than {MAX_SPEECH_CHARS} characters."})
            return

        allowed_voices = VOICES if engine == "pocket-tts" else KOKORO_VOICES
        if voice not in allowed_voices:
            self._json(400, {"error": f"Unknown voice {voice!r} for {engine}.", "voices": list(allowed_voices)})
            return

        started = time.perf_counter()
        stop = threading.Event()
        self.send_response(200)
        self._cors_headers()
        self.send_header("Content-Type", FRAMED_CONTENT_TYPE if units else "audio/pcm")
        self.send_header("X-Sample-Rate", str(TTS_SAMPLE_RATE))
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        sent = 0
        first_ms: float | None = None
        speak = self.speak

        def spoken() -> Iterator[bytes]:
            for index, part in enumerate(units or [text]):
                if units:
                    yield frame(b"M", index.to_bytes(4, "big"))
                inner = speak(part, voice, stop, engine)
                try:
                    for chunk in inner:
                        if chunk:
                            yield frame(b"A", chunk) if units else chunk
                finally:
                    inner.close()
                if stop.is_set():
                    return

        chunks = spoken()
        finished = False
        try:
            for chunk in chunks:
                if not chunk:
                    continue
                if first_ms is None:
                    first_ms = (time.perf_counter() - started) * 1000
                self.wfile.write(f"{len(chunk):x}\r\n".encode() + chunk + b"\r\n")
                self.wfile.flush()
                sent += len(chunk)
            self.wfile.write(b"0\r\n\r\n")
            finished = True
        except (BrokenPipeError, ConnectionResetError):
            log(f"speech cancelled by the page after {sent} bytes")
            return
        except Exception as error:  # noqa: BLE001 - reported, and the stream is ended
            log(f"speech FAILED after {sent} bytes: {error!r}")
            self.close_connection = True
            return
        finally:
            if not finished:
                stop.set()
            chunks.close()
        seconds = sent / 2 / TTS_SAMPLE_RATE
        elapsed = time.perf_counter() - started
        rss_mb, peak_mb = memory_mb()
        log(
            f"spoke engine={engine} chars={len(text)} units={len(units) if units else 0} voice={voice} "
            f"first={first_ms or 0:.0f}ms audio={seconds:.2f}s took={elapsed:.2f}s "
            f"speed={seconds / max(elapsed, 1e-6):.2f}x rss={rss_mb}MB peak={peak_mb}MB"
        )

    def _transcription(self) -> None:
        if self.transcribe is None:
            self._json(503, {"error": "Recognition is not loaded in this helper."})
            return
        if self._content_type() not in ("audio/wav", "audio/x-wav", "audio/wave"):
            self._json(415, {"error": "Send the recording as audio/wav."})
            return
        raw = self._body(MAX_WAV_BYTES)
        if raw is None:
            return
        try:
            pcm = read_wav_pcm16_mono_16k(raw)
        except ValueError as error:
            self._json(400, {"error": str(error)})
            return
        started = time.perf_counter()
        try:
            text = self.transcribe(pcm)
        except Exception as error:  # noqa: BLE001 - reported to the page
            log(f"transcription FAILED seconds={len(pcm) / 2 / STT_SAMPLE_RATE:.2f}: {error!r}")
            self._json(500, {"error": "Recognition failed on this computer."})
            return
        log(
            f"transcribed audio={len(pcm) / 2 / STT_SAMPLE_RATE:.2f}s "
            f"took={time.perf_counter() - started:.2f}s chars={len(text)}"
        )
        self._json(200, {"text": text})


def build_server(
    origins: list[str],
    speak: SpeakFn,
    transcribe: TranscribeFn | None,
    health: dict,
    port: int = DEFAULT_PORT,
) -> ThreadingHTTPServer:
    allowed = frozenset(o for o in (normalise_origin(v) for v in origins) if o)
    if not allowed:
        raise ValueError("start the helper with at least one --origin, the address you open Synapse Local on")
    handler = type("BoundHandler", (Handler,), {
        "origins": allowed,
        "speak": staticmethod(speak),
        "transcribe": staticmethod(transcribe) if transcribe else None,
        "health": health,
    })
    return ThreadingHTTPServer(("127.0.0.1", port), handler)


def stream_cancel_kwargs(generate: Callable[..., object]) -> Callable[[threading.Event], dict]:
    """Pass `stop` to Pocket TTS when its signature supports it."""
    try:
        accepts = "stop" in inspect.signature(generate).parameters
    except (TypeError, ValueError):
        accepts = False
    return (lambda stop: {"stop": stop}) if accepts else (lambda stop: {})


LEAD_SILENCE_PEAK = 600
LEAD_KEEP_SAMPLES = TTS_SAMPLE_RATE // 25


def without_lead_silence(chunks: Iterator[bytes]) -> Iterator[bytes]:
    """16 bit PCM chunks with the quiet run before the first word removed."""
    heard = False
    for chunk in chunks:
        if heard or len(chunk) % 2:
            yield chunk
            continue
        samples = memoryview(chunk).cast("h")
        loud = next((i for i, value in enumerate(samples) if abs(value) >= LEAD_SILENCE_PEAK), None)
        if loud is None:
            continue
        heard = True
        yield chunk[max(0, loud - LEAD_KEEP_SAMPLES) * 2:]


def split_kokoro_phrases(text: str, max_chars: int = KOKORO_CHUNK_TARGET_CHARS) -> list[str]:
    """Split text into short sentence/clause phrases so Kokoro bounds activation memory."""
    cleaned = re.sub(r"\s+", " ", text).strip()
    if not cleaned:
        return []
    parts = re.split(r"(?<=[.!?;:])\s+", cleaned)
    phrases: list[str] = []
    for part in parts:
        rest = part.strip()
        while len(rest) > max_chars:
            cut = max(rest.rfind(", ", 0, max_chars), rest.rfind(" ", 0, max_chars))
            if cut < max_chars // 3:
                cut = max_chars
            phrases.append(rest[:cut].strip())
            rest = rest[cut:].lstrip(" ,")
        if rest:
            phrases.append(rest)
    return phrases


def _download_atomic(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    log(f"downloading Kokoro asset {dest.name} ...")
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(url, timeout=180) as response, tmp.open("wb") as out:
            while chunk := response.read(256 * 1024):
                out.write(chunk)
        os.replace(tmp, dest)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise
    log(f"downloaded {dest.name} ({dest.stat().st_size // (1024 * 1024)} MB) in {time.perf_counter() - started:.1f}s")


def float32_to_pcm16(audio) -> bytes:
    import numpy as np

    clipped = np.clip(audio, -1.0, 1.0)
    return (clipped * 32767.0).astype(np.int16).tobytes()


def load_kokoro_speaker(cache_dir: Path, threads: int) -> Callable[[str, str, threading.Event, bool], Iterator[bytes]]:
    """Lazy loader for Kokoro-82M ONNX; loads cleanly once when a Kokoro engine is requested."""
    load_lock = threading.Lock()
    synth_lock = threading.Lock()
    kokoro_instance = None

    def ensure_loaded():
        nonlocal kokoro_instance
        if kokoro_instance is not None:
            return kokoro_instance
        with load_lock:
            if kokoro_instance is not None:
                return kokoro_instance
            model_path = cache_dir / "kokoro-v1.0.onnx"
            voices_path = cache_dir / "voices-v1.0.bin"
            if not model_path.is_file():
                _download_atomic(KOKORO_MODEL_URL, model_path)
            if not voices_path.is_file():
                _download_atomic(KOKORO_VOICES_URL, voices_path)

            import onnxruntime as ort
            from kokoro_onnx import Kokoro

            started = time.perf_counter()
            options = ort.SessionOptions()
            options.intra_op_num_threads = threads
            session = ort.InferenceSession(str(model_path), sess_options=options, providers=["CPUExecutionProvider"])
            kokoro_instance = Kokoro.from_session(session, str(voices_path))
            rss_mb, peak_mb = memory_mb()
            log(
                f"Kokoro-82M loaded in {time.perf_counter() - started:.1f}s, "
                f"threads={threads} rss={rss_mb}MB peak={peak_mb}MB"
            )
            return kokoro_instance

    def speak_kokoro(text: str, voice: str, stop: threading.Event, chunked: bool) -> Iterator[bytes]:
        engine = ensure_loaded()
        lang = "en-gb" if voice.startswith("b") else "en-us"
        segments = split_kokoro_phrases(text) if chunked else [text]
        with synth_lock:
            for segment in segments:
                if stop.is_set():
                    return
                samples, _sr = engine.create(segment, voice=voice, speed=1.0, lang=lang)
                pcm = float32_to_pcm16(samples)
                del samples
                step = KOKORO_STREAM_SLICE_SAMPLES * 2
                for offset in range(0, len(pcm), step):
                    if stop.is_set():
                        return
                    yield pcm[offset:offset + step]

    return speak_kokoro


def load_speaker(threads: int, kokoro_cache: Path = DEFAULT_KOKORO_CACHE) -> SpeakFn:
    import torch
    from pocket_tts import TTSModel

    torch.set_num_threads(threads)
    started = time.perf_counter()
    model = TTSModel.load_model()
    states = {DEFAULT_VOICE: model.get_state_for_audio_prompt(DEFAULT_VOICE)}
    log(f"speech model loaded in {time.perf_counter() - started:.1f}s, threads={threads}")
    lock = threading.Lock()

    cancel = stream_cancel_kwargs(model.generate_audio_stream)
    if not cancel:
        log("this pocket-tts cannot be interrupted mid sentence; a barge-in stops at the next sentence")

    speak_kokoro = load_kokoro_speaker(kokoro_cache, max(threads, 4))

    def speak(text: str, voice: str, stop: threading.Event, engine: str = DEFAULT_ENGINE) -> Iterator[bytes]:
        if engine == "kokoro-chunked":
            yield from speak_kokoro(text, voice, stop, True)
            return
        if engine == "kokoro-unchunked":
            yield from speak_kokoro(text, voice, stop, False)
            return

        with lock:
            if voice not in states:
                states[voice] = model.get_state_for_audio_prompt(voice)
            pcm = (
                (chunk.clamp(-1, 1) * 32767).short().detach().cpu().numpy().tobytes()
                for chunk in model.generate_audio_stream(states[voice], text, **cancel(stop))
            )
            for data in without_lead_silence(pcm):
                yield data
                if stop.is_set():
                    return

    return speak


def load_transcriber(name: str, threads: int) -> TranscribeFn:
    import numpy as np
    import onnx_asr
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    started = time.perf_counter()
    model = onnx_asr.load_model(name, quantization="int8", sess_options=options)
    log(f"recognition model {name} loaded in {time.perf_counter() - started:.1f}s, threads={threads}")
    lock = threading.Lock()

    def transcribe(pcm: bytes) -> str:
        audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
        with lock:
            return str(model.recognize(audio, sample_rate=STT_SAMPLE_RATE)).strip()

    return transcribe


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Synapse Local voice helper")
    parser.add_argument("--origin", action="append", required=True,
                        help="The address you open Synapse Local on. Repeat for more than one.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--tts-threads", type=int, default=2,
                        help="Pocket TTS is fastest on 1 or 2 threads; more is slower.")
    parser.add_argument("--stt-model", default="nemo-parakeet-tdt-0.6b-v2",
                        help="Any onnx-asr model name, or 'none' to run speech only.")
    parser.add_argument("--stt-threads", type=int, default=4)
    parser.add_argument("--kokoro-cache", type=Path, default=DEFAULT_KOKORO_CACHE,
                        help="Directory where Kokoro-82M ONNX weights are cached.")
    args = parser.parse_args(argv)

    speak = load_speaker(args.tts_threads, args.kokoro_cache)
    transcribe = None if args.stt_model == "none" else load_transcriber(args.stt_model, args.stt_threads)
    health = {
        "status": "ok",
        "name": "synapse-voice-helper",
        "version": VERSION,
        "tts": {
            "model": "pocket-tts",
            "engines": list(ENGINES),
            "sampleRate": TTS_SAMPLE_RATE,
            "voices": list(VOICES),
            "kokoroVoices": list(KOKORO_VOICES),
        },
        "stt": None if transcribe is None else {"model": args.stt_model, "sampleRate": STT_SAMPLE_RATE},
    }
    try:
        server = build_server(args.origin, speak, transcribe, health, args.port)
    except ValueError as error:
        log(str(error))
        return 2
    except OSError as error:
        log(f"could not listen on 127.0.0.1:{args.port}: {error}. Is another copy already running?")
        return 1
    log(f"ready on http://127.0.0.1:{args.port} for {sorted(server.RequestHandlerClass.origins)}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
