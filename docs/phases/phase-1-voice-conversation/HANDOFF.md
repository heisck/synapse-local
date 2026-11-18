# phase-1-voice-conversation: handoff

**Current chunk:** 1.9 minimal screen and benchmark.
**Next step:** build `src/app/page.tsx` and `src/components/conversation/` (set/save CLI command via `PUT /api/providers/command`, pick provider & model, type → stream reply + speak via `SpeechFeed` + `speakSpeechFeedWithPocketTts`, stop mid-reply, log `timeToFirstTextMs` and `timeToFirstAudioMs` in `PROGRESS.md`), then run the Phase 1 end-of-phase code & security review.
**Blockers:** none. Gemini CLI adapter waits until it is installed.
