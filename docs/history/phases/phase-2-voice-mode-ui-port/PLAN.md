# phase-2-voice-mode-ui-port: plan

**Goal:** Port the Synapse voice mode screen and mascot as is (`../synapse/src/components/tutor/VoiceMode.tsx`), wired to the phase 1 pipeline. New-design elements are added on top of it, not instead of it.

**Vision:** none; this is a port of the existing Synapse design.

## Decisions (2026-11-18)

- **Packages (pinned to `../synapse` / npm cache):** `framer-motion` (`^12.42.2`), `lucide-react` (`^0.525.0`), `@ricky0123/vad-web` (`^0.0.30`), `onnxruntime-web` (`^1.27.0`), `clsx` (`^2.1.1`), `tailwind-merge` (`^3.6.0`), plus `jsdom`, `@testing-library/react`, `@testing-library/dom` in `devDependencies` for React component unit tests.
- **VAD & ONNX static assets:** Copied from `node_modules/@ricky0123/vad-web/dist/` and `node_modules/onnxruntime-web/dist/` into `public/vad/` by `scripts/copy-vad-assets.mjs` (run on `postinstall`, `predev`, `prebuild`); `/public/vad/` is gitignored so ~40 MB of WASM/ONNX binaries stay out of git.
- **Local-only voice pipeline:** Unlike Synapse Cloud, `synapse-local` has no Deepgram Flux / Synapse Audio server route or browser Web Speech fallback. Microphone capture pairs one shared `getUserMedia` stream (`echoCancellation`, `noiseSuppression`, `autoGainControl`) with Silero VAD (`@ricky0123/vad-web`, `getStream` reused so VAD and the level meter never open two mics) and local Parakeet STT (`voice-helper` `/v1/audio/transcriptions`), and replies stream through `/api/conversation/stream` → `SpeechFeed` → `helperSpeechStream` (framed `units` + `onUnit`) → `PcmQueue` + `ReadAlongText`.
- **Hold-to-talk default:** `VoiceMode` defaults `handsFree` to `false` on open (toggleable to Hands-free via the `...` menu) so opening Voice Mode starts in push-to-talk without triggering on background speech; `...` also exposes `voiceScreen` prefs (`Show reply text`, `Follow spoken words`, `Auto-hide controls`) until a full Settings page is built.
- **Screen blocks (`shown`) rendering:** KaTeX / `react-markdown` are scheduled for Phase 4 (`phase-0-project-setup/PLAN.md`), so `VoiceMode` renders `shown` (code fences, display maths, tables) in a clean `<pre>` card inside `VoiceStage`'s `visual` slot while preserving the full `VoiceStage` layout and mascot compact transition.

## Code map

- `scripts/copy-vad-assets.mjs` — copies Silero VAD + ONNX Runtime Web assets to `public/vad/`
- `src/app/globals.css`, `src/app/layout.tsx`, `src/lib/utils.ts` — Synapse CSS theme tokens + `cn`
- `src/lib/voice/{barge-in,read-along,voice-screen,local-mic-vad}.ts` — ported voice logic + Silero VAD / WebRTC mic capture
- `src/components/mascot/synapse-mascot.tsx` — ported `SynapseMascot` SVG rig
- `src/hooks/use-push-to-talk.ts` — ported Space/touch/pointer hold-to-talk hook
- `src/components/voice/{voice-stage,voice-mode}.tsx` — ported `VoiceStage` + `VoiceMode` wired to Phase 1
- `src/components/conversation/minimal-voice-workspace.tsx` — adds "Voice mode" launcher and mirrors voice turns + `sessionId`

## Chunks

### 2.1 Packages, VAD assets, and Synapse theme tokens

- **Goal:** Install Phase 2 dependencies from cache, automate copying `/vad/` ONNX/Silero assets, and port Synapse theme tokens and `cn`.
- **Files:** `package.json`, `.gitignore`, `scripts/copy-vad-assets.mjs`, `src/app/globals.css`, `src/app/layout.tsx`, `src/lib/utils.ts`
- **Tests:** `tests/lib/utils.test.ts`, `tests/scripts/copy-vad-assets.test.ts`
- **Done when:** `public/vad/` contains all 7 runtime files, `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, and `npm run build` are clean.

### 2.2 Voice logic modules and local mic + Silero VAD

- **Goal:** Port `barge-in.ts`, `read-along.ts`, `voice-screen.ts`, add `splitSpeechUnits` and silence trimming, and build `local-mic-vad.ts` (WebRTC noise-suppressed single mic + Silero VAD + barge-in + Parakeet STT).
- **Files:** `src/lib/voice/barge-in.ts`, `src/lib/voice/read-along.ts`, `src/lib/voice/voice-screen.ts`, `src/lib/voice/local-mic-vad.ts`, `src/lib/speech/split-reply-into-speech-chunks.ts`, `src/lib/speech/pocket-tts-client.ts`
- **Tests:** `tests/lib/voice/{barge-in,read-along,voice-screen,local-mic-vad}.test.ts`, `tests/lib/speech/split-reply-into-speech-chunks.test.ts`, `tests/lib/speech/pocket-tts-client.test.ts`
- **Done when:** All unit/edge tests pass and gates are clean.

### 2.3 Mascot, VoiceStage, and usePushToTalk

- **Goal:** Port `SynapseMascot`, `VoiceStage` primitives (`VoiceShell`, `VoiceStage`, `VoiceMascot`, `VoiceControls`, `ReadAlongText`, `useControlsAwake`), and `usePushToTalk` with component tests.
- **Files:** `src/components/mascot/synapse-mascot.tsx`, `src/components/voice/voice-stage.tsx`, `src/hooks/use-push-to-talk.ts`
- **Tests:** `tests/components/mascot/synapse-mascot.test.tsx`, `tests/components/voice/voice-stage.test.tsx`, `tests/hooks/use-push-to-talk.test.tsx`
- **Done when:** All component and hook tests pass in jsdom and gates are clean.

### 2.4 VoiceMode screen wired to Phase 1 and workspace integration

- **Goal:** Port `VoiceMode` wired to `/api/conversation/stream`, Pocket TTS framed units + `PcmQueue`, and `local-mic-vad.ts`; add launcher and turn mirroring to `MinimalVoiceWorkspace`; add component tests for both `VoiceMode` and `MinimalVoiceWorkspace`.
- **Files:** `src/components/voice/voice-mode.tsx`, `src/components/conversation/minimal-voice-workspace.tsx`
- **Tests:** `tests/components/voice/voice-mode.test.tsx`, `tests/components/conversation/minimal-voice-workspace.test.tsx`
- **Done when:** All tests, `tsc`, `lint`, `next build`, and live browser verification pass; Phase 2 review findings fixed.
