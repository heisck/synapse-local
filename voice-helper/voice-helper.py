# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = [
#   # Named directly so the CPU index below applies: uv honours `sources` for
#   # direct dependencies only, and as a transitive one torch resolved to the
#   # CUDA build, several GB of NVIDIA libraries a CPU helper never touches.
#   "torch>=2.5",
#   # 3.2.0 or later: `generate_audio_stream(stop=...)` first shipped there,
#   # and it is what stops generation the moment the page hangs up. 4.0.1's
#   # default model is english_2026-10, the same size as 3.3.0's english_2026-09,
#   # with fixes for misread numbers and acronyms (phase 7).
#   "pocket-tts==4.0.1",
#   "onnx-asr[cpu,hub]==0.12.0",
#   "kokoro>=0.9.4",
#   "en-core-web-sm @ https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl",
#   "numpy>=2",
#   "av==17.1.0",  # FFmpeg atempo, including its native libraries on supported desktops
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

    uv run voice-helper/voice-helper.py

Pass `--origin` to allow additional origins, or `--stt-model none` for TTS only.
It listens on 127.0.0.1 only and answers only requests from allowed origins (none without an Origin), which keeps
other web pages out but not a local program that sends a matching Origin. It serves:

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
import sys
import threading
import time
import wave
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

try:
    import resource
except ImportError:  # Windows does not ship Unix's `resource` module.
    resource = None  # type: ignore[assignment]

VERSION = 1
DEFAULT_PORT = 18230
DEFAULT_ORIGINS = ("http://localhost:3000", "http://127.0.0.1:3000")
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

KOKORO_REPO_ID = "hexgrad/Kokoro-82M"
KOKORO_STREAM_SLICE_SAMPLES = TTS_SAMPLE_RATE // 5  # 200 ms slices
KOKORO_CHUNK_TARGET_CHARS = 180

FRAMED_CONTENT_TYPE = "application/x-synapse-speech"
MAX_UNITS = 64


def change_tempo(chunks: Iterator[bytes], tempo: float) -> Iterator[bytes]:
    """Stretch each spoken unit without lowering pitch. Flush the filter before the next word timing mark."""
    from fractions import Fraction

    import av

    graph = av.filter.Graph()
    source = graph.add_abuffer(
        sample_rate=TTS_SAMPLE_RATE, format="s16", layout="mono", time_base=Fraction(1, TTS_SAMPLE_RATE)
    )
    graph.link_nodes(source, graph.add("atempo", str(tempo)), graph.add("abuffersink"))
    graph.configure()

    def drain() -> Iterator[bytes]:
        while True:
            try:
                output = graph.pull()
            except (av.error.BlockingIOError, av.error.EOFError):
                return
            # Planes can include alignment padding after the last sample.
            yield bytes(output.planes[0])[:output.samples * 2]

    for chunk in chunks:
        if not chunk:
            continue
        audio = av.AudioFrame(format="s16", layout="mono", samples=len(chunk) // 2)
        audio.planes[0].update(chunk)
        audio.sample_rate = TTS_SAMPLE_RATE
        graph.push(audio)
        yield from drain()
    graph.push(None)
    yield from drain()


def frame(kind: bytes, payload: bytes) -> bytes:
    return kind + len(payload).to_bytes(4, "big") + payload


SpeakFn = Callable[[str, str, threading.Event, str], Iterator[bytes]]
TranscribeFn = Callable[[bytes], str]


def log(message: str) -> None:
    print(f"[VoiceHelper] {message}", flush=True)


def exit_when_stdin_closes() -> None:
    """The launcher holds the other end of stdin. When it dies, even by SIGKILL, the pipe closes and the
    helper stops too, so no orphan keeps the port with an allow-list for a page that is gone."""
    def watch() -> None:
        while sys.stdin.buffer.read(65536):
            pass
        log("the launcher has gone; stopping")
        os._exit(0)

    threading.Thread(target=watch, name="launcher-watch", daemon=True).start()


def memory_mb() -> tuple[int, int]:
    """Current RSS and peak RSS in MiB (cross-platform: Linux, macOS, Windows)."""
    peak_mb = 0
    if resource is not None:
        raw_peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        # macOS reports ru_maxrss in bytes; Linux reports KiB.
        peak_mb = int(raw_peak // (1024 * 1024) if sys.platform == "darwin" else raw_peak // 1024)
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
        # A browser always sends Origin here (another port is another origin), so this stops other web pages and
        # casual local tools. It is not a lock: a local program can send any Origin it likes, and the helper only
        # turns text into speech and speech into text, so nothing it serves needs one.
        origin = self.headers.get("Origin")
        return origin is not None and self._known(origin)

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
        elif self.path == "/v1/audio/prepare":
            body = self._body(MAX_JSON_BYTES)
            if body is None:
                return
            try:
                voice = json.loads(body)["voice"]
            except (ValueError, KeyError, TypeError):
                voice = None
            if voice not in KOKORO_VOICES:
                self._json(400, {"error": "Select a Kokoro voice."})
                return
            with self.prepare_lock:
                if voice not in self.prepared:
                    try:
                        for _ in self.speak("Ready.", voice, threading.Event(), "kokoro-chunked"):
                            pass
                        self.prepared.add(voice)
                    except Exception as error:
                        log(f"voice preparation failed voice={voice} error={error!r}")
                        self._json(503, {"error": "Voice preparation failed."})
                        return
            self._json(200, {"ready": True})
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

        pace = request.get("pace", "original")
        if pace not in ("original", "gentle", "slow"):
            self._json(400, {"error": "Unknown speech pace."})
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
                    audio = inner if pace == "original" else change_tempo(inner, 0.86 if pace == "gentle" else 0.76)
                    for chunk in audio:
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
            f"spoke engine={engine} pace={pace} chars={len(text)} units={len(units) if units else 0} voice={voice} "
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
        try:
            self._json(200, {"text": text})
        except (BrokenPipeError, ConnectionResetError):
            # Releasing push-to-talk cancels the partial transcript and asks for the whole utterance.
            self.close_connection = True
            log("the page cancelled the transcript before delivery")


def build_server(
    origins: list[str],
    speak: SpeakFn,
    transcribe: TranscribeFn | None,
    health: dict,
    port: int = DEFAULT_PORT,
) -> ThreadingHTTPServer:
    allowed = frozenset(o for o in (normalise_origin(v) for v in origins) if o)
    if not allowed:
        raise ValueError("start the helper with at least one valid --origin, e.g. http://localhost:3000")
    handler = type("BoundHandler", (Handler,), {
        "origins": allowed,
        "speak": staticmethod(speak),
        "transcribe": staticmethod(transcribe) if transcribe else None,
        "health": health,
        "prepared": set(),
        "prepare_lock": threading.Lock(),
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
    # Kokoro emits audio after an entire phrase. Bound its first inference at a word boundary.
    if phrases and len(phrases[0]) > 36:
        cut = phrases[0].rfind(" ", 0, 19)
        if cut > 0:
            phrases[:1] = [phrases[0][:cut], phrases[0][cut + 1:]]
    return phrases


def float32_to_pcm16(audio) -> bytes:
    import numpy as np

    arr = audio.detach().cpu().numpy() if hasattr(audio, "detach") else np.asarray(audio, dtype=np.float32)
    clipped = np.clip(arr, -1.0, 1.0)
    return (clipped * 32767.0).astype(np.int16).tobytes()


def load_kokoro_speaker(threads: int) -> Callable[[str, str, threading.Event, bool], Iterator[bytes]]:
    """Share one quantized CPU model across voices, retaining native inference offline."""
    load_lock = threading.Lock()
    synth_lock = threading.Lock()
    pipelines = {}
    session = None
    vocab = {}
    backend_ready = False

    def get_pipeline(lang_code):
        nonlocal session, vocab, backend_ready
        with load_lock:
            if lang_code in pipelines:
                return pipelines[lang_code]
            from huggingface_hub import hf_hub_download
            from kokoro import KPipeline
            import torch

            if not backend_ready and not torch.cuda.is_available():
                import onnxruntime as ort
                try:
                    weights = hf_hub_download("onnx-community/Kokoro-82M-v1.0-ONNX", "onnx/model_quantized.onnx",
                                              revision="1939ad2a8e416c0acfeecc08a694d14ef25f2231", token=False)
                    config = hf_hub_download(KOKORO_REPO_ID, "config.json", token=False)
                    vocab = json.loads(Path(config).read_text())["vocab"]
                    options = ort.SessionOptions()
                    options.intra_op_num_threads = threads
                    options.inter_op_num_threads = 1
                    session = ort.InferenceSession(weights, options, providers=["CPUExecutionProvider"])
                except Exception as error:
                    log(f"Kokoro quantized CPU model unavailable; using native weights: {error!r}")
            backend_ready = True
            shared = next(iter(pipelines.values())).model if pipelines else True
            started = time.perf_counter()
            pipeline = KPipeline(lang_code=lang_code, repo_id=KOKORO_REPO_ID, model=False if session else shared)
            pipelines[lang_code] = pipeline
            log(f"Kokoro lang={lang_code} backend={'onnx-q8' if session else 'native'} threads={threads} loadSeconds={time.perf_counter()-started:.2f}")
            return pipeline

    def synthesize(pipeline, segment, voice):
        import numpy as np
        for _, phonemes, audio in pipeline(segment, voice=voice, split_pattern=None):
            if session is not None:
                ids = [vocab[ch] for ch in phonemes if ch in vocab]
                if not ids:
                    continue
                pack = pipeline.load_voice(voice)
                style = pack[len(phonemes)-1].numpy().reshape(1, 256)
                audio = session.run(None, {
                    "input_ids": np.array([[0, *ids, 0]], dtype=np.int64),
                    "style": style, "speed": np.ones(1, dtype=np.float32),
                })[0]
            yield float32_to_pcm16(audio)

    def speak_kokoro(text: str, voice: str, stop: threading.Event, chunked: bool) -> Iterator[bytes]:
        pipeline = get_pipeline("b" if voice.startswith("b") else "a")
        segments = split_kokoro_phrases(text) if chunked else [text]
        with synth_lock:
            for segment in segments:
                if stop.is_set():
                    return
                pieces = synthesize(pipeline, segment, voice)
                if not chunked:
                    pieces = [b"".join(pieces)]
                for pcm in pieces:
                    step = KOKORO_STREAM_SLICE_SAMPLES * 2
                    for offset in range(0, len(pcm), step):
                        if stop.is_set():
                            return
                        yield pcm[offset:offset + step]

    return speak_kokoro


def load_speaker(threads: int, kokoro_threads: int) -> SpeakFn:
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

    speak_kokoro = load_kokoro_speaker(kokoro_threads)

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


PHONON_MODEL = "phonon-2"
# The launcher adds fermion-research for that run, with the CPU torch index (scripts/dev-with-voice-helper.mjs).
PHONON_INSTALL = "SYNAPSE_STT_MODEL=phonon-2 npm run dev"


def load_phonon_transcriber(threads: int, tts_threads: int) -> TranscribeFn:
    """Phonon-2, opt in. Measured 2026-12-12 (i5-1335U, 4 threads): 83-436 ms on 1-7 s clips against Parakeet's
    213-716 ms, but 2.85% word errors on clean read speech against 1.68%, and it garbled code words ("localhost")."""
    import os

    import numpy as np

    os.environ.setdefault("FERMION_CPU_THREADS", str(threads))
    try:
        import fermion
        import torch
    except ImportError as error:
        raise SystemExit(f"[VoiceHelper] {PHONON_MODEL} needs fermion-research: run {PHONON_INSTALL}") from error

    started = time.perf_counter()
    speech = fermion.load_speech(PHONON_MODEL, quiet=True)
    # Loading resets torch's thread count, which Pocket TTS shares; Phonon's own encoder keeps its C thread pool.
    torch.set_num_threads(tts_threads)
    log(f"recognition model {PHONON_MODEL} loaded in {time.perf_counter() - started:.1f}s, threads={threads}")
    lock = threading.Lock()

    def transcribe(pcm: bytes) -> str:
        audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
        with lock:
            text, _decode_s, _audio_s = speech.transcribe_array(audio)
        return str(text).strip()

    return transcribe


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Synapse Local voice helper")
    parser.add_argument("--origin", action="append", default=None,
                        help="The address you open Synapse Local on (default: localhost:3000 & 127.0.0.1:3000).")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--tts-threads", type=int, default=2,
                        help="Pocket TTS is fastest on 1 or 2 threads; more is slower.")
    # Measured 2026-12-10 on 12 cores under load 3-6: Kokoro's 2-word phrase took 1.51 s (median) on 2 threads,
    # 0.96 s on 4 and 0.94 s on 6; Pocket's own count stays at 2.
    parser.add_argument("--kokoro-threads", type=int, default=4,
                        help="Threads for Kokoro's ONNX model; 4 keeps the first phrase fast on a busy machine.")
    parser.add_argument("--stt-model", default="nemo-parakeet-tdt-0.6b-v2",
                        help=f"Any onnx-asr model name, '{PHONON_MODEL}' (run: {PHONON_INSTALL}), "
                             "or 'none' to run speech only.")
    parser.add_argument("--stt-threads", type=int, default=4)
    parser.add_argument("--prefetch", action="store_true",
                        help="Download and warm up local TTS and STT models, then exit.")
    parser.add_argument("--exit-when-stdin-closes", action="store_true",
                        help="Stop when the launcher that started this helper goes away.")
    args = parser.parse_args(argv)
    if args.exit_when_stdin_closes:
        exit_when_stdin_closes()

    origins = args.origin or list(DEFAULT_ORIGINS)
    speak = load_speaker(args.tts_threads, args.kokoro_threads)
    if args.stt_model == "none":
        transcribe = None
    elif args.stt_model == PHONON_MODEL:
        transcribe = load_phonon_transcriber(args.stt_threads, args.tts_threads)
    else:
        transcribe = load_transcriber(args.stt_model, args.stt_threads)
    if args.prefetch:
        log("all local TTS and STT models are cached and ready.")
        return 0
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
            "prepare": True,
        },
        "stt": None if transcribe is None else {"model": args.stt_model, "sampleRate": STT_SAMPLE_RATE},
    }
    try:
        server = build_server(origins, speak, transcribe, health, args.port)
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
