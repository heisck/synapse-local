# phase-1-voice-conversation: progress

## 1.1 Find installed provider CLIs — done 2026-11-17

- **State:** `detectInstalledProviderClis()` checks `claude`, `codex`, `gemini` in parallel; never throws. On this machine only Claude Code (2.1.325) is installed.
- **Changed:** `src/lib/providers/detect-installed-provider-clis.ts`, tests in `tests/` and `model-tests/`.
- **Traps:** `execFile` reports a missing command as `code: "ENOENT"` and a timeout as `killed: true, code: null`.

## 1.2 Stream a reply from Claude Code — done 2026-11-17

- **State:** 40 fast tests, 4 live Haiku tests (reply, resume remembers, unknown model), tsc and lint clean. Real Haiku reply: first text about 2.5 s after start, about 4 s total.
- **Changed:** shared `ProviderReplyRequest`/`ProviderReplyEvent`/`ProviderReplyError`, Claude Code parser and streamer, two fixtures.
- **Traps:**
  - An unknown model still ends with `subtype: "success"`; the failure is only in `is_error: true`. Always check `is_error`.
  - The prompt goes on stdin: as an argument, a prompt starting with `-` would be read as a flag.
  - The real stream's first event lists local paths and settings: never commit raw recordings as fixtures.
  - The "kill the CLI when the reader stops early" test was checked by removing the kill line: it fails without it.

## 1.3 User-set CLI commands and model lists — done 2026-11-18

- **State:** the user's command per provider is saved in `~/.config/synapse-local/provider-commands.json` and used by detection and replies. Antigravity models come from `agy models` (18 listed); Claude Code offers its aliases.
- **Changed:** settings store, model lists, dispatcher `streamProviderReply`; Gemini CLI replaced by Antigravity (`agy`, 1.5.10 here) in the provider list.
- **Traps:**
  - `agy models` prints a "Fetching available models..." line before the tab-separated list.
  - A wrong Claude model still fails inside the CLI (no list to check against); the dispatcher appends the aliases only when the failure comes before any text.

## 1.4 Local routes — done 2026-11-18

- **State:** 124 fast tests, 5 live model tests, tsc and lint clean. Checked by hand on the dev server: real Haiku stream arrives as `text` events then `done`; other websites get 403; a flag-like model gets 400; a wrong model returns the alias list; a missing command is refused with the `type <alias>` tip and nothing is saved.
- **Changed:** request guard, request parser, routes `conversation/stream`, `providers`, `providers/models`, `providers/command`; `npm run dev` binds to 127.0.0.1.
- **Traps:**
  - Next route files may only export HTTP handlers and route config, so helpers live in `src/lib/`.
  - The guard's tests were checked by disabling each of its three checks: each break fails tests.
  - Tests for 1.3 and 1.4 were written by a Haiku agent (owner's rule) and checked the same way.

## 1.5 Antigravity adapter and the shared CLI runner — done 2026-11-18

- **State:** 163 fast tests, 8 live tests (3 Antigravity: reply, resume, lockdown), tsc and lint clean. Gemini CLI is back in the provider list (not installed here, no adapter yet).
- **Changed:** start/stream/kill logic moved from the Claude adapter into `run-streaming-provider-cli.ts`; Antigravity parser and adapter; every CLI now runs in `~/.cache/synapse-local/provider-workdir`; vitest points XDG config/cache at a temp folder.
- **Traps:**
  - The owner's Antigravity config auto-approves every tool (`always-proceed`, `command(*)`). Our session-only `--settings` deny list overrides it; the live lockdown test proves no file is written. Deny-list and `--print=` mutations each fail unit tests.
  - `agy --print` takes the next argument as the prompt. Use `--print=` with `--input-format stream-json` and the prompt on stdin.
  - Antigravity loads the user's global `~/.gemini/GEMINI.md` rules regardless; they shaped a test reply ("Skipped: … Risk: None."). Not fixable by flag.
  - About 11k input tokens per Antigravity turn even for "hi" (its own system prompt plus the global rules).

## 1.5b Codex adapter — done 2026-11-18

- **State:** 199 fast tests, 12 live tests (Codex: reply, resume, lockdown, model list), tsc and lint clean. Claude Code, Antigravity and Codex all stream through the same route.
- **Changed:** `src/lib/providers/codex/`, Codex model list from `codex debug models`, dispatcher routes `codex`. Provider-terms rules in AGENTS.md section 8 (owner approved).
- **Traps:**
  - Codex sends whole messages, not word-by-word text, so speech for Codex starts only when its first message is complete.
  - Codex prints transient `{"type":"error","message":"Reconnecting..."}` lines; treating them as fatal breaks good replies (mutation-checked).
  - `codex exec resume` has no `--sandbox` flag; the read-only sandbox is set with `-c sandbox_mode="read-only"` for both forms (mutation-checked).
  - About 26k input tokens per Codex turn even for "hi" (its own system prompt).
  - A ChatGPT plan can hit its usage limit; the error arrives as `turn.failed` and is shown to the user as-is.

## 1.6 Split reply text into speech chunks — done 2026-11-18

- **State:** 225 fast tests (26 new speech-splitting tests), tsc and lint clean. Handles both incremental deltas (Claude/Antigravity) and whole messages (Codex).
- **Changed:** `src/lib/speech/split-reply-into-speech-chunks.ts` (`SpeechFeed`, `splitReplyIntoSpeechChunks`, `splitForScreen`, `toSpeakableText`, `lastSentenceEnd`), `tests/lib/speech/split-reply-into-speech-chunks.test.ts`, `PLAN.md` note.
- **Traps:**
  - In Synapse, `compactSpeech.ts` is Opus audio compression; the text/markdown splitting lived in `speechFeed.ts` and `tts.ts`.
  - Raw CLI streams can emit periods and newlines inside an unclosed ```` ``` ```` code fence or incomplete table row mid-stream; holding back unclosed screen markers during `push`/`update` prevents speaking half-written code or tripping the rewrite guard when the closing fence arrives.

## 1.6b Hardening & persistent CLI model cache — done 2026-11-18

- **State:** 244 fast tests (18 files), 2 free live CLI model-list tests, tsc and lint all clean.
- **Changed:**
  - `list-provider-models.ts`, `api/providers/route.ts`, `api/providers/models/route.ts`, `api/providers/command/route.ts`: persistent stale-while-revalidate disk cache (`$XDG_CACHE_HOME/synapse-local/provider-models-cache.json`) kept forever as fallback, background-refreshed after 5 min or CLI version change, invalidated on command change; JSON/missing-`visibility` parser fallbacks for future CLI updates.
  - `run-streaming-provider-cli.ts`: `SIGKILL` escalation after 2s if a CLI ignores `SIGTERM`, plus 120s inactivity timeout reset on stdout/stderr activity.
  - `find-cross-site-request-problem.ts`: requires `Origin` or `Sec-Fetch-Site` on non-GET/HEAD requests.
  - `provider-command-settings.ts`: serialized per-path writes with UUID temp files.
  - `parse-conversation-request.ts` & `split-reply-into-speech-chunks.ts`: allows `/` in model/session IDs (blocking `..`), preserves `snake_case` underscores, and omits `~~~` code fences.

## 1.7 Pocket TTS speaking — done 2026-11-18

- **State:** 264 fast tests (19 files, 20 new Pocket TTS client tests), 2 live Pocket TTS round-trip tests (`pocket-tts-roundtrip.test.ts`), tsc and lint all clean.
- **Changed:** `voice-helper/voice-helper.py` (ported from Synapse `public/voice-helper.py`), `src/lib/speech/pocket-tts-client.ts` (`probeVoiceHelper`, `prepareForPocket`, `PcmQueue`, `helperSpeechStream`, `helperTranscribe`, `speakChunksWithPocketTts`, `speakSpeechFeedWithPocketTts`), `tests/lib/speech/pocket-tts-client.test.ts`, `model-tests/lib/speech/pocket-tts-roundtrip.test.ts`.
- **Traps:**
  - `uv run --offline` failed before the first `uv run` resolved `pocket-tts==3.3.0`; running `uv run voice-helper/voice-helper.py --help` once warmed the uv environment (53 packages in 1.7s, CPU PyTorch + HuggingFace models already cached).
  - Live round trip synthesized 5.71s of 24 kHz audio in 3.75s (~1.5x incl. HTTP + trim) and transcribed back word-accurately (`"Osmosis moves water across a membrane. Check slide 21."`).

## 1.8 Audio input experiment & Codex shell lockdown — done 2026-11-18

- **State:** 264 fast tests, 3 live audio-input checks + 3 live Codex reply/lockdown tests, tsc and lint clean. Recorded provider audio-support table in `PLAN.md`.
- **Changed:** `model-tests/audio-input-support.test.ts`, `PLAN.md` (audio-input table + Codex flags), `src/lib/providers/codex/stream-codex-reply.ts` + `tests/lib/providers/codex/stream-codex-reply.test.ts` (`--disable shell_tool --disable unified_exec`).
- **Traps:**
  - None of Claude Code (`2.1.327`), Antigravity (`1.5.10`), or Codex (`0.169.0-alpha.11.1`) accept an audio file on a turn; local Parakeet STT via `voice-helper` → plain text on stdin is the universal path.
  - Before disabling `shell_tool` / `unified_exec`, Codex's `read-only` sandbox blocked writes but STILL allowed read-only bash commands (it ran `cat ~/.codex/skills/...` and `python` on a `/tmp` WAV path). Adding `--disable shell_tool --disable unified_exec` stops shell execution completely and cut Codex's base input tokens from ~26k down to ~14.5k.

## 1.9 Minimal screen, Codex word-by-word streaming, and benchmark — done 2026-11-18

- **State:** 260 fast tests (20 files), 6 live tests (Codex `app-server` streaming/resume/lockdown + 3-provider voice-turn benchmark), tsc and lint clean.
- **Changed:**
  - `src/lib/providers/run-streaming-provider-cli.ts` (`onRawLine` interactive stdin hook), `src/lib/providers/codex/{parse-codex-stream-line,stream-codex-reply}.ts`, fixtures & tests: switched Codex from `codex exec` to `codex app-server --stdio` so all 3 providers now stream word-by-word deltas.
  - `src/lib/conversation/stream-conversation-turn.ts`, `src/components/conversation/minimal-voice-workspace.tsx`, `src/app/page.tsx`, `tests/lib/conversation/stream-conversation-turn.test.ts`, `model-tests/lib/conversation/voice-turn-benchmark.test.ts`.
- **Benchmark (`"Explain osmosis in one short sentence."` → Pocket TTS `eponine`):**
  - Claude Code (`haiku`): first text **1547 ms**, first audio **2501 ms**, total **8803 ms** (187 chars)
  - Codex (`gpt-6-luna` via `app-server`): first text **5036 ms**, first audio **5823 ms**, total **8782 ms** (115 chars; 11 word deltas on `"Count from one to five"`)
  - Antigravity (`gemini-3.8-flash-low`): first text **5843 ms** (cold `agy models` took 3121 ms; cached turns skip this), first audio **6658 ms**, total **15090 ms** (266 chars)
- **Traps:**
  - `codex app-server` has no `--model` CLI flag (model is passed in `thread/start`/`turn/start`) and no `--ignore-user-config`, so it still starts user MCP servers from `~/.codex/config.toml` even when `hooks`/`plugins`/`apps`/`shell_tool` are disabled; client sets `approvalPolicy: "untrusted"` and refuses any server-initiated request.
  - React 19 `react-hooks/set-state-in-effect` flagged helper functions calling `setState` inside `useEffect` and `setOrigin(window.location.origin)` on mount; solved with `useSyncExternalStore` for `origin`, derived `commandDrafts`, and `fetch(...).then(...)` with cancellation flags.
  - `npm run build` compiled all routes cleanly then stopped at Next.js 16.4.4's `SecurityFatalError` upgrade check.

## End-of-phase review, Next.js 16.4.6 upgrade, & browser E2E — done 2026-11-18

- **State:** Phase 1 complete. Upgraded `next` + `eslint-config-next` to `16.4.6` (`npm run build` clean), passed live Playwright/Chrome browser E2E against `next start` + `voice-helper`, passed end-of-phase Opus (`pro`) code + security review, and fixed all 4 confirmed findings with 4 new regression tests.
- **Fixes from review:**
  - `src/lib/conversation/stream-conversation-turn.ts`: catch `AbortError` from `readServerSentEvents` when `signal.aborted` and always `await speechPromise` before returning or throwing, preventing orphaned audio cleanup.
  - `src/lib/speech/split-reply-into-speech-chunks.ts`: preserve trailing whitespace during streaming in `extractScreenBlocks` and handle EOF whitespace trimming in `SpeechFeed.set`, so split markers (`$`, `` ` ``) after consumed whitespace never trigger `this.stuck`.
  - `src/app/api/conversation/stream/route.ts`: link a local `AbortController` to `request.signal` and abort it in `cancel()` + ignore cancelled `pull()` completion/errors, killing blocked CLI children right away instead of queuing behind `reply.next()`.
  - `src/components/conversation/minimal-voice-workspace.tsx`: sequence model fetches with `modelsRequestRef` and disable the Provider `<select>` + Refresh button during `savingCommand` so stale responses cannot overwrite a newly selected provider's models.

## Post-phase latency, warm CLI pool, and Kokoro TTS updates — done 2026-11-18

- **State:** Verified `npm run test:models` (`9` test files, `20` live tests passed across Claude Code, Codex, Antigravity, Pocket TTS round-trip, and voice-turn benchmark).
- **Changed:**
  - `src/lib/providers/codex/stream-codex-reply.ts`: added `-c mcp_servers={}` to `buildCodexArgs()`, dropping `codex app-server` `thread/start` handshake from `5,384 ms` to `160 ms`.
  - `src/lib/providers/warm-provider-cli.ts`, `stream-claude-code-reply.ts`, `stream-antigravity-reply.ts`, `stream-codex-reply.ts`: bounded LRU warm CLI pool (max `4` workers across provider+command+model+workdir, `10 min` idle TTL, single-entry dedupe per slot, atomic clean kill on error/abort/New session). Preserves warm workers when closing Voice Mode, switching models/providers and returning, or refreshing the browser.
  - `voice-helper/voice-helper.py` & `src/lib/speech/pocket-tts-client.ts`: made `--origin` optional (defaults to `localhost:3000` & `127.0.0.1:3000`) and added `kokoro-chunked` + `kokoro-unchunked` alongside `pocket-tts` using cached PyTorch `hexgrad/Kokoro-82M`.
- **Known limits carried forward:** Turn 1 of a fresh session still pays cold `agy` CLI boot (`8.6–26.4 s`) until Turn 2+ reuses the warm worker; Kokoro ONNX was swapped to PyTorch `kokoro>=0.9.4` because GitHub Release downloads timed out on slow connections.


