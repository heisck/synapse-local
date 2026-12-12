import type { ProviderId } from "./detect-installed-provider-clis";

/** How each provider is named to the learner. Kept apart from detection, which needs Node, so the page can use it. */
export const PROVIDER_DISPLAY_NAMES: Readonly<Record<ProviderId, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  "gemini-cli": "Gemini CLI",
};

/** The provider's name, or its id when unknown. */
export function providerDisplayName(id: string): string {
  return (PROVIDER_DISPLAY_NAMES as Record<string, string>)[id] ?? id;
}
