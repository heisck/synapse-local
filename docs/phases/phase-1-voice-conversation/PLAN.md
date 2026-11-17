# phase-1-voice-conversation: plan

**Goal:** the user types (or speaks) a question, the chosen provider CLI streams a reply, and Pocket TTS starts
speaking it before the reply finishes. Measure time-to-first-text and time-to-first-audio per provider.

**Vision:** [layer 1](../../build_layers/layer-1-voice-conversation.md)

## Decisions

- The app never handles provider credentials. It runs the CLI the user already installed and signed in to (Claude Code, Codex, Gemini).
- CLIs are started with `spawn` and an argument array, never through a shell, so user text cannot become a command.
- One shared interface for every provider: `streamProviderReply({ prompt, model, sessionId }) → async iterable of text deltas`. Each provider is an adapter behind it.
- Speech: reuse the Synapse Pocket TTS helper and its client code, not a rewrite.
- Audio input straight into a CLI is an experiment (chunk 1.7), not an assumption.
- The screen in this phase is minimal. The real voice mode UI and mascot come in phase 2.

## Code map

| Path | What |
| --- | --- |
| `src/lib/providers/` | CLI detection and one adapter folder per provider |
| `src/lib/speech/` | Reply-to-speech-chunk splitting, Pocket TTS client |
| `src/app/api/conversation/` | Local route streaming reply text to the browser |
| `voice-helper/` | The Python Pocket TTS helper, ported from `../synapse/public/voice-helper.py` |
| Source to port | `../synapse/src/lib/voice/{helper,pcm,wav,compactSpeech,speechFeed}.ts` |

## Chunks

Each chunk: verify the CLI's real flags first (`--help`, or a haiku lookup), record them here, then build.

### 1.1 Find installed provider CLIs
- **Files:** `src/lib/providers/detect-installed-provider-clis.ts`
- **Tests:** CLI present, missing, hangs (timeout), prints an unexpected version string.
- **Done when:** returns each provider with installed yes/no and version.

### 1.2 Stream a reply from Claude Code
- **Files:** `src/lib/providers/provider-reply-stream-types.ts` (the shared interface), `src/lib/providers/claude-code/{parse-claude-code-stream-line,stream-claude-code-reply}.ts`
- **CLI call (checked on Claude Code 2.1.325):** `claude --print --output-format stream-json --verbose --include-partial-messages --model <m> --tools "" --strict-mcp-config --setting-sources "" [--resume <id>] [--system-prompt <p>]`, prompt on stdin. Text arrives as `stream_event` → `content_block_delta` → `text_delta`; the run ends with a `result` event (`is_error`, `result`, `session_id`).
- **Tests:** fixtures in `tests/fixtures/claude-code-stream/` (hand-trimmed from real output: the real `init` event holds local paths); live calls in `model-tests/`.
- **Done when:** yields text deltas in order and surfaces CLI errors clearly.

### 1.3 Codex and Gemini adapters
- **Files:** `src/lib/providers/codex/…`, `src/lib/providers/gemini/…` behind the same interface.
- **Tests:** as 1.2, per provider.

### 1.4 Local streaming route
- **Files:** `src/app/api/conversation/stream/route.ts`
- **Tests:** streams deltas as server-sent events; unknown provider → 400; CLI missing → clear error; client disconnect kills the CLI process.

### 1.5 Split reply text into speech chunks
- **Files:** `src/lib/speech/split-reply-into-speech-chunks.ts` (ported from Synapse `compactSpeech`/`speechFeed`)
- **Tests:** sentence boundaries, code blocks and markdown not spoken, very long sentence, empty input.

### 1.6 Pocket TTS speaking
- **Files:** `voice-helper/`, `src/lib/speech/pocket-tts-client.ts`
- **Tests:** helper not running → clear message; chunks play in order; stop mid-reply. Live round trip in `model-tests/`.

### 1.7 Audio input experiment
- **Files:** `model-tests/audio-input-support.test.ts`
- **Done when:** a table here records, per provider, whether its CLI accepts an audio file, and the fallback chosen.

### 1.8 Minimal screen and benchmark
- **Files:** `src/app/page.tsx`, `src/components/conversation/…`
- **Done when:** type → hear reply works for each installed provider; time-to-first-text and time-to-first-audio are logged and recorded in PROGRESS.md.
