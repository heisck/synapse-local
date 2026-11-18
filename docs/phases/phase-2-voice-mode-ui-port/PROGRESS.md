# phase-2-voice-mode-ui-port: progress

## 2.1 Packages, VAD assets, and Synapse theme tokens — done 2026-11-18

- **State:** 22 test files (266 tests), `tsc`, `lint`, and `next build` all clean.
- **Changed:** `package.json`, `.gitignore`, `eslint.config.mjs`, `scripts/copy-vad-assets.mjs`, `src/app/globals.css`, `src/app/layout.tsx`, `src/lib/utils.ts`, `tests/lib/utils.test.ts`, `tests/scripts/copy-vad-assets.test.ts`.
- **Traps:**
  - `eslint .` linted the copied minified ONNX/VAD files in `public/vad/` (151 warnings) until `"public/vad/**"` was added to `eslint.config.mjs` ignores.

## 2.2 Voice logic modules and local mic + Silero VAD — done 2026-11-18

- **State:** 26 test files (276 tests), `tsc`, and `lint` all clean.
- **Changed:** `src/lib/voice/{barge-in,read-along,voice-screen,local-mic-vad}.ts`, `src/lib/speech/split-reply-into-speech-chunks.ts` (`splitSpeechUnits`), `vitest.setup.ts`, `vitest.config.ts`, and unit tests under `tests/lib/voice/`.
- **Traps:**
  - Under Node 22 + jsdom 30, `window.localStorage` returns `undefined` (Node's experimental WebStorage warning) even with `url: "http://localhost/"`; `vitest.setup.ts` provides a clean in-memory `Storage` stub when `getItem` is missing, plus `cleanup()`, `matchMedia`, and `Element.prototype.scrollTo`.

## 2.3 Mascot, VoiceStage, and usePushToTalk — done 2026-11-18

- **State:** 29 test files (281 tests), `tsc`, and `lint` all clean.
- **Changed:** `src/components/mascot/synapse-mascot.tsx`, `src/components/voice/voice-stage.tsx`, `src/hooks/use-push-to-talk.ts`, and component/hook tests under `tests/components/` and `tests/hooks/`.
- **Traps:**
  - Removed unused `useEffect`/`useState` imports in `synapse-mascot.tsx` so `npm run lint` has zero warnings.

## 2.4 VoiceMode screen, review fixes, and browser verification — done 2026-11-18

- **State:** 31 test files (290 tests), `tsc`, `lint`, and `next build` all clean; headless Chromium against `npm run start` + `voice-helper` verified `"Pocket TTS ready"`, `VoiceMode`, `VoiceMascot`, `/vad/` (`silero_vad_legacy.onnx`, `ort-wasm-simd-threaded.{mjs,wasm}` HTTP 200), Silero VAD `"Listening, just talk"`, and `Hands-free` → `Hold to talk` toggle with zero console or page errors.
- **Changed:** `src/components/voice/voice-mode.tsx`, `src/components/conversation/minimal-voice-workspace.tsx`, `src/lib/voice/local-mic-vad.ts`, `src/hooks/use-push-to-talk.ts`, plus React component tests in `tests/components/voice/voice-mode.test.tsx`, `tests/components/conversation/minimal-voice-workspace.test.tsx`, and expanded coverage in `tests/lib/voice/local-mic-vad.test.ts`, `tests/hooks/use-push-to-talk.test.tsx`, and `tests/components/voice/voice-stage.test.tsx`.
- **Fixes from end-of-phase review:**
  - `src/components/voice/voice-mode.tsx`: clear `TURN_DEADLINE_MS` right after the SSE stream finishes (before `await speaking`), wire `AbortController` into `transcribeSpeechUtterance` and `startLocalMicVad`, interrupt in `talk.onStart` when `stateRef.current !== "listening"`, and wrap the `!canCapture` fallback inside `VoiceShell` for modal focus trapping.
  - `src/hooks/use-push-to-talk.ts`: add `onBlur: () => finish(false)` so focus loss during an `Enter` key hold cancels cleanly.
  - `src/lib/voice/local-mic-vad.ts`: accept `signal?: AbortSignal` for mid-init cancellation and destroy `vad` via `Promise.resolve(vad.destroy())` if `vad.start()` throws.
- **Traps:**
  - An accidental `"node": "^27.0.0-alpha.0.1.1"` dependency in `package.json` shadowed system Node inside `npm run` / `npx` scripts and broke Next.js 16.4.6 SSR with `TypeError: rawHeaders.hasOwnProperty is not a function`; removing it via `npm uninstall node` restored `npm run dev` and `npm run start` cleanly.

## 2.5 UX polish, Kokoro A/B modes, and persisted warm workspace — done 2026-11-18

- **State:** `31` test files (`296` tests), `9` model test files (`20` live tests), `tsc`, `eslint`, and `next build` all clean; Playwright Chromium reload check against `next start` verified model/speech/voice persistence across hard refresh (`F5`) with zero console/page errors.
- **Changed:**
  - `src/components/conversation/minimal-voice-workspace.tsx` & `src/lib/conversation/workspace-prefs.ts`: replaced native `<select>` dropdowns with `OptionPopover` buttons, added `Default` badges, bare speaker preview buttons, **Speech** engine selector (`Pocket TTS`, `Kokoro 82M (chunked)`, `Kokoro 82M (no chunking)`), and persisted `localStorage` preferences + per-model `sessionIds` (capped at `8`, zero duplicates) across Voice Mode close, model switches, and page refreshes; window focus triggers stale-while-revalidate background model list refresh.
  - `src/components/voice/voice-mode.tsx`: Hold to talk (`handsFree = false`) default on open; `kokoro-unchunked` defers speech until full reply arrival and omits unit splitting.
- **Traps:**
  - Importing `PROVIDER_IDS` at value-level in `"use client"` `workspace-prefs.ts` pulled `node:child_process` into the browser `/page` Turbopack chunk; switched to `import type { ProviderId }` + local `VALID_PROVIDER_IDS`.




