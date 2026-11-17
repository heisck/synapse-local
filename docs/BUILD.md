# Synapse Local: how we build (read this first)

Synapse Local is the free, open-source version of Synapse: the best agent-intelligence UI tool.

## Test models (owner's rule, 2026-11-17)

All tests and test-agent work during the build use the cheapest model of the tool in use:

| Tool | Test model |
| --- | --- |
| Claude Code | Haiku |
| Codex | Luna |
| Antigravity | Flash |

## The loop

See [the-build-loop.md](the-build-loop.md): small chunks, build and test each (tests are mandatory), ONE review after everything is built, then commit. The reviewer is Sonnet, or Opus for technical ranges. Review does not replace tests.

## Where the instructions live

- Root [AGENTS.md](../AGENTS.md) and [CLAUDE.md](../CLAUDE.md): the live rules every agent loads. GEMINI and Codex read AGENTS.md.
- [build-guide/Orchestrate.md](build-guide/Orchestrate.md), [build-guide/Advisor.md](build-guide/Advisor.md): orchestration and the Opus advisor.
- [agent-memory/](agent-memory/): saved working preferences for the build agents.

## UI

Port the Synapse voice mode UI as is, with the same mascot. Add elements from the new design on top of the existing Synapse design. Not started; plan it as its own phase folder (AGENTS.md section 5).
