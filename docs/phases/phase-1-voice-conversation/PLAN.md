# phase-1-voice-conversation: plan

**Goal:** the user types (or speaks) a question, the chosen provider CLI streams a reply, and Pocket TTS starts
speaking it before the reply finishes. Measure time-to-first-text and time-to-first-audio per provider.

**Vision:** [layer 1](../../build_layers/layer-1-voice-conversation.md)

## Decisions

- The app never handles provider credentials. It runs the CLI the user already installed and signed in to: Claude Code (`claude`), Codex (`codex`), Antigravity (`agy`), Gemini CLI (`gemini`).
- The user says how they start each CLI (a command name or full path), saved in `~/.config/synapse-local/provider-commands.json`. A shell alias cannot be run by the app; the user pastes the path `type <alias>` shows. A command is saved only after `<command> --version` works.
- Model names: Antigravity lists its models (`agy models`), so unknown models are refused before starting. Claude Code has no list command; its aliases (haiku, sonnet, opus, fable) are offered, and a failed unknown model gets them in the error.
- Every route refuses requests not from this app's own page (Host must be this machine, Origin and Sec-Fetch-Site same-origin), and `npm run dev` binds to 127.0.0.1: the routes start programs on the user's machine.
- Owner, 2026-11-18: Claude Code and Antigravity first; Codex and Gemini CLI once installed. Keep Gemini CLI in the list.
- Every provider CLI runs in an empty folder (`~/.cache/synapse-local/provider-workdir`), never the repo, so it loads no project instructions and sees no project files. User text always goes in on stdin.
- Antigravity sessions get session-only `--settings` that deny commands and file writes (`command(*)`, `write_file(*)`) and `toolPermission: request-review`: the user's own Antigravity config may auto-approve everything. Proven by a live test that asks it to write files. Reading tools (`read_file` in its empty folder, `read_url`) are allowed since phase 5 (owner, 2026-11-18: keep the models' built-in tools).
- Known: Antigravity always loads the user's global rules (`~/.gemini/GEMINI.md`); their output conventions can appear in replies and be spoken. No flag turns this off.
- CLIs are started with `spawn` and an argument array, never through a shell, so user text cannot become a command.
- One shared interface for every provider: `streamProviderReply({ prompt, model, sessionId }) → async iterable of text deltas`. Each provider is an adapter behind it.
- Speech: reuse the Synapse Pocket TTS helper and its client code, not a rewrite.
- Audio input straight into a CLI is an experiment (chunk 1.8), not an assumption. Result: none of the CLIs accept headless audio input, so Phase 2 microphone capture pairs **Parakeet TDT 0.6B v2 int8** (`voice-helper` `/v1/audio/transcriptions`) with **Silero VAD** (`@ricky0123/vad-web`) and browser WebRTC `noiseSuppression`, `echoCancellation`, and `autoGainControl` (ported from Synapse `audioLive.ts`) so background noise never triggers transcription.
- The screen in this phase is minimal. The real voice mode UI and mascot come in phase 2.

## Provider terms (checked 2026-11-18)

| Provider | Our use | Status | Source |
| --- | --- | --- | --- |
| Claude Code | `claude -p` on the user's own login | Allowed: the rules do not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription"; plan limits "assume ordinary, individual usage" | [code.claude.com legal-and-compliance](https://code.claude.com/docs/en/legal-and-compliance) (read directly) |
| Codex | `codex exec` on the user's own login | Allowed as far as found: OpenAI recommends API keys for automation; no rule found against a user scripting their own CLI | learn.chatgpt.com/docs/auth (via research agent; OpenAI Terms of Use not yet read: read before a public release) |
| Gemini CLI | `gemini -p` on the user's own login | Official binary fine; using its OAuth from other software ("for example, using OpenClaw with Gemini CLI OAuth") "is a violation" and can suspend the account | [gemini-cli tos-privacy.md](https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md) (read directly) |
| Antigravity | `agy --print` on the user's own login | Gray: no official terms page found; reported suspensions were for third-party OAuth reuse, not for running `agy` | community reports only |

Hermes Agent / OpenClaw / OpenCode lost access (Anthropic enforcement from about 2026-04-04) because they used subscription OAuth tokens directly against the API from their own code. We never touch tokens; we run the official binary. Rules for every phase: AGENTS.md section 8.

Known edge: Claude Code runs with `--setting-sources ""` (so the user's hooks and settings don't change replies). A user who signs in through a custom `apiKeyHelper` setting would lose that sign-in; revisit if anyone reports it. <!-- not-code: apiKeyHelper; a Claude Code setting -->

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
- **CLI call (checked on Claude Code 2.1.325):** `claude --print --output-format stream-json --verbose --include-partial-messages --model <m> --allowedTools WebSearch WebFetch --strict-mcp-config --setting-sources "" [--resume <id>] [--system-prompt <p>]`, prompt on stdin. Built-in tools stay on since phase 5; anything that needs approval (shell, writes) is declined because print mode cannot ask. Text arrives as `stream_event` → `content_block_delta` → `text_delta`; the run ends with a `result` event (`is_error`, `result`, `session_id`).
- **Tests:** fixtures in `tests/fixtures/claude-code-stream/` (hand-trimmed from real output: the real `init` event holds local paths); live calls in `model-tests/`.
- **Done when:** yields text deltas in order and surfaces CLI errors clearly.

### 1.3 User-set CLI commands and model lists
- **Files:** `src/lib/settings/provider-command-settings.ts`, `src/lib/providers/list-provider-models.ts`, `src/lib/providers/stream-provider-reply.ts` (picks the adapter, applies the saved command, checks the model), `detect-installed-provider-clis.ts` (takes the user's commands).
- **Tests:** missing/corrupt settings file, atomic save, invalid commands; `agy models` parsing; unknown model refused (Antigravity) or explained (Claude Code).

### 1.4 Local routes
- **Files:** `src/lib/http/find-cross-site-request-problem.ts`, `src/lib/conversation/parse-conversation-request.ts`, `src/app/api/conversation/stream/route.ts` (POST, server-sent events `text`/`done`/`error`), `src/app/api/providers/route.ts` (GET detection), `src/app/api/providers/models/route.ts` (GET), `src/app/api/providers/command/route.ts` (PUT).
- **Tests:** cross-site and other-machine requests refused; bad body → 400; events in order; provider error → `error` event; client disconnect stops the CLI.

### 1.5 Antigravity adapter and the shared CLI runner
- **Files:** `src/lib/providers/run-streaming-provider-cli.ts` (start, stream, errors, kill: shared by every adapter), `src/lib/providers/antigravity/{parse-antigravity-stream-line,stream-antigravity-reply}.ts`, `src/lib/providers/get-provider-working-directory.ts`.
- **CLI call (checked on agy 1.5.10):** `agy --print= --input-format stream-json --output-format stream-json --model <m> --disable-slash-commands --settings <lockdown JSON> [--conversation <id>]`, stdin `{"event":"user","message":{"role":"user","content":"..."}}`. Text arrives in `step_update` events with `step_type: agent_response`; tool attempts are `step_type: tool`; the run ends with `result` (`status`, `response`, `error`, `conversation_id`). `--print` must be attached (`--print=`), or it swallows the next flag as the prompt.
- **Tests:** fixtures in `tests/fixtures/antigravity-stream/`; live reply, resume and lockdown proof in `model-tests/`.
- **Codex (updated 2026-11-18, codex-cli 0.169.0-alpha.11.1):** `codex app-server --stdio -c sandbox_mode="read-only" --disable shell_tool --disable unified_exec --disable apps --disable hooks --disable plugins --disable remote_plugin --disable skill_search` plus `--disable browser_use --disable in_app_browser --disable computer_use`. Phase 5 turned image viewing back on and keeps the rest off, because each can read any file, including `~/.codex/auth.json`., JSON-RPC `initialize` → `thread/start` or `thread/resume` (`sandbox: "read-only"`, `approvalPolicy: "untrusted"`) → `turn/start` (`input: [{ type: "text", text }]`). Streams word-by-word via `item/agentMessage/delta` (matching Claude Code and Antigravity); client declines any server-initiated approval/tool request and closes stdin on `turn/completed` (or `willRetry: false` error). `willRetry: true` ("Reconnecting...") notices are transient. Models from `codex debug models` (`visibility: "list"`, by priority).
- **Gemini CLI:** same pattern, once installed (its own chunk).

### 1.6 Split reply text into speech chunks
- **Files:** `src/lib/speech/split-reply-into-speech-chunks.ts` (ported from Synapse `speechFeed`/`tts`)
- **Tests:** sentence boundaries, code blocks and markdown not spoken, very long sentence, empty input.

### 1.7 Pocket TTS speaking
- **Files:** `voice-helper/`, `src/lib/speech/pocket-tts-client.ts`
- **Tests:** helper not running → clear message; chunks play in order; stop mid-reply. Live round trip in `model-tests/`.

### 1.8 Audio input experiment
- **Files:** `model-tests/audio-input-support.test.ts`
- **Done when:** a table here records, per provider, whether its CLI accepts an audio file, and the fallback chosen.

| Provider | Tested on | Accepts audio file? | Interactive `/voice` & observed result | Fallback chosen |
| --- | --- | --- | --- | --- |
| Claude Code | `claude 2.1.327` | No | Interactive TUI `/voice` is mic-to-text dictation only (`/api/ws/speech_to_text/voice_stream`); `--print` has no audio flag and `stream-json` `input_audio` exited `1` | Local Parakeet STT (`POST /v1/audio/transcriptions` on `voice-helper`) → plain text on stdin |
| Antigravity | `agy 1.5.10` | No | Interactive TUI `/voice` (`f5`) is dictation + `agy mic-serve` (`127.0.0.1:4713`) forwards a host mic to a remote TUI; `--print=` `stream-json` rejected `input_audio` (`only "text"` supported) | Local Parakeet STT (`voice-helper`) → plain text on stdin |
| Codex | `codex-cli 0.169.0-alpha.11.1` | No | Interactive TUI has `/voice` (`in_app_voice`); `codex exec` has only `-i/--image`; even `codex app-server` `localAudio` <!-- not-code: localAudio; a Codex app-server field --> replied `"I can't hear or transcribe the audio here"` (`realtime_conversation` is `removed`) | Local Parakeet STT (`voice-helper`) → plain text on stdin |
| Gemini CLI | Not installed | Untested | Pending installation | Local Parakeet STT (`voice-helper`) until re-tested |

### 1.9 Minimal screen and benchmark
- **Files:** `src/app/page.tsx`, `src/components/conversation/…`
- **Done when:** the screen asks how the user starts each CLI (saved through `PUT /api/providers/command`), offers the provider's models, and type → hear reply works; time-to-first-text and time-to-first-audio are logged and recorded in PROGRESS.md.
