# phase-1-voice-conversation: plan

**Goal:** the user types (or speaks) a question, the chosen provider CLI streams a reply, and Pocket TTS starts
speaking it before the reply finishes. Measure time-to-first-text and time-to-first-audio per provider.

**Vision:** [layer 1](../../build_layers/layer-1-voice-conversation.md)

## Decisions

- The app never handles provider credentials. It runs the CLI the user already installed and signed in to: Claude Code (`claude`), Codex (`codex`), Antigravity (`agy`).
- The user says how they start each CLI (a command name or full path), saved in `~/.config/synapse-local/provider-commands.json`. A shell alias cannot be run by the app; the user pastes the path `type <alias>` shows. A command is saved only after `<command> --version` works.
- Model names: Antigravity lists its models (`agy models`), so unknown models are refused before starting. Claude Code has no list command; its aliases (haiku, sonnet, opus, fable) are offered, and a failed unknown model gets them in the error.
- Every route refuses requests not from this app's own page (Host must be this machine, Origin and Sec-Fetch-Site same-origin), and `npm run dev` binds to 127.0.0.1: the routes start programs on the user's machine.
- Owner, 2026-11-18: build with Claude Code only for now; Antigravity is installed, Codex will be installed later.
- CLIs are started with `spawn` and an argument array, never through a shell, so user text cannot become a command.
- One shared interface for every provider: `streamProviderReply({ prompt, model, sessionId }) → async iterable of text deltas`. Each provider is an adapter behind it.
- Speech: reuse the Synapse Pocket TTS helper and its client code, not a rewrite.
- Audio input straight into a CLI is an experiment (chunk 1.7), not an assumption.
- The screen in this phase is minimal. The real voice mode UI and mascot come in phase 2.

## Code map

| Path | What |
| --- | --- |
| `src/lib/providers/` | CLI detection, model lists, the dispatcher, one adapter folder per provider |
| `src/lib/settings/` | The user's saved CLI commands |
| `src/lib/http/` | The same-app request guard every route uses |
| `src/lib/speech/` | Reply-to-speech-chunk splitting, Pocket TTS client |
| `src/app/api/` | Local routes: `conversation/stream`, `providers`, `providers/models`, `providers/command` |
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

### 1.3 User-set CLI commands and model lists
- **Files:** `src/lib/settings/provider-command-settings.ts`, `src/lib/providers/list-provider-models.ts`, `src/lib/providers/stream-provider-reply.ts` (picks the adapter, applies the saved command, checks the model), `detect-installed-provider-clis.ts` (takes the user's commands).
- **Tests:** missing/corrupt settings file, atomic save, invalid commands; `agy models` parsing; unknown model refused (Antigravity) or explained (Claude Code).

### 1.4 Local routes
- **Files:** `src/lib/http/find-cross-site-request-problem.ts`, `src/lib/conversation/parse-conversation-request.ts`, `src/app/api/conversation/stream/route.ts` (POST, server-sent events `text`/`done`/`error`), `src/app/api/providers/route.ts` (GET detection), `src/app/api/providers/models/route.ts` (GET), `src/app/api/providers/command/route.ts` (PUT).
- **Tests:** cross-site and other-machine requests refused; bad body → 400; events in order; provider error → `error` event; client disconnect stops the CLI.

### 1.5 Antigravity and Codex adapters
- **Files:** `src/lib/providers/antigravity/…` now (`agy --print --output-format stream-json`, check the real stream first), `src/lib/providers/codex/…` once Codex is installed.
- **Tests:** as 1.2, per provider.

### 1.6 Split reply text into speech chunks
- **Files:** `src/lib/speech/split-reply-into-speech-chunks.ts` (ported from Synapse `compactSpeech`/`speechFeed`)
- **Tests:** sentence boundaries, code blocks and markdown not spoken, very long sentence, empty input.

### 1.7 Pocket TTS speaking
- **Files:** `voice-helper/`, `src/lib/speech/pocket-tts-client.ts`
- **Tests:** helper not running → clear message; chunks play in order; stop mid-reply. Live round trip in `model-tests/`.

### 1.8 Audio input experiment
- **Files:** `model-tests/audio-input-support.test.ts`
- **Done when:** a table here records, per provider, whether its CLI accepts an audio file, and the fallback chosen.

### 1.9 Minimal screen and benchmark
- **Files:** `src/app/page.tsx`, `src/components/conversation/…`
- **Done when:** the screen asks how the user starts each CLI (saved through `PUT /api/providers/command`), offers the provider's models, and type → hear reply works; time-to-first-text and time-to-first-audio are logged and recorded in PROGRESS.md.
