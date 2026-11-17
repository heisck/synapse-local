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
