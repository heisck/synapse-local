# phase-1-voice-conversation: handoff

**Current chunk:** 1.7 Pocket TTS speaking.
**Next step:** port `../synapse/public/voice-helper.py` to `voice-helper/` and `../synapse/src/lib/voice/{helper,pcm,wav}.ts` into `src/lib/speech/pocket-tts-client.ts`, wired to `SpeechFeed` / `splitReplyIntoSpeechChunks`.
**Blockers:** none. Gemini CLI adapter waits until it is installed.
