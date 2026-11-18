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
