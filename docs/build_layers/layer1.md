Yes, I understand exactly what you're trying to build. You're essentially creating a **lightweight, open-source, local-first version of Synapse**, where the intelligence comes from existing AI providers rather than requiring users to download large language models.

And for now, we're focusing strictly on **Layer 1: The conversational AI and real-time voice pipeline.**

## **Layer 1 — Architecture**

**User speaks or types**

Single-screen interface with an interactive mascot

**Local application layer**

localhost • provider selection • session management • streaming

Codex CLI

Claude CLI

Gemini / Antigravity

**Streaming model response**

Text tokens arrive incrementally

**Pocket TTS → Real-time audio**

Speak buffered text chunks while more text is generated

## **What I've understood**

1\. **Zero unnecessary infrastructure.** No Redis, Upstash, hosted database, or complicated backend. One user, one laptop, one lightweight local application.

2\. **Bring your existing AI access.** Users install and authenticate supported CLIs, such as Codex, Claude Code, or Gemini CLI. The application communicates through their supported local command interfaces rather than managing provider credentials itself.

3\. **Provider switching.** Choose a provider and an available model, such as Haiku, Gemini Flash, or a Codex-supported model, without changing the interface.

4\. **Native speech input is the experiment.** We want to determine whether each provider's supported interface accepts audio directly, avoiding a separate speech-to-text stage.

5\. **Real-time streaming speech output.** As text arrives, Pocket TTS begins synthesizing and playing chunks. We reuse the working Pocket TTS implementation from the existing Synapse repository.

6\. **Minimal interface.** A large, clean conversational screen, with a central mascot that visually responds when you're speaking and when the AI is responding.

## **Three technical distinctions worth preserving**

**First: CLI access is not automatically unrestricted access.** Running an officially authenticated CLI locally is possible, but routing another application's requests through it may still be subject to provider terms and supported integration methods. We'll distinguish documented integrations from unsupported workarounds rather than assuming a localhost proxy makes everything permitted.

**Second: a model understanding audio doesn't mean its CLI accepts audio.** A multimodal model might support audio through one API but only text through its CLI. That's exactly what we need to benchmark, provider by provider.

**Third: native audio understanding and real-time voice are different capabilities.** Even if a model accepts an audio recording directly, it might process the complete recording before responding. That differs from continuous streaming audio with low-latency turn-taking.

## **Our first benchmark**

We'll measure these separately:

| Measurement          | What we want to know                                                |
| -------------------- | ------------------------------------------------------------------- |
| Audio input support  | Can the selected CLI accept speech natively?                        |
| Time to first text   | How quickly does the model begin responding?                        |
| Time to first audio  | How quickly does Pocket TTS start speaking?                         |
| Streaming continuity | Can speech play smoothly without waiting for the complete response? |
| Resource usage       | How much CPU and RAM does the pipeline consume?                     |

The key measurement is **time from finishing your speech to hearing the first generated audio**, not just model inference speed.

And one important thing: we're **not designing the entire application yet**. We're establishing the first layer, identifying its technical constraints, and preparing to test it.
