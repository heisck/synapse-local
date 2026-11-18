# phase-1-voice-conversation: handoff

**Current chunk:** 1.6 split reply text into speech chunks.
**Next step:** read `../synapse/src/lib/voice/compactSpeech.ts` and `speechFeed.ts`, port the splitting into `src/lib/speech/split-reply-into-speech-chunks.ts`. Codex sends whole messages and Claude/Antigravity send small deltas: the splitter must handle both.
**Blockers:** none. Gemini CLI adapter waits until it is installed.
