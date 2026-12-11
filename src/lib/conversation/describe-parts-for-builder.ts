import type { PartPlan } from "@/lib/tools/workspace-tools";

/** The voice's words the builder sees: the latest, enough to match its tone and terms without a long prompt. */
const VOICE_SAID_CHARS = 800;

/**
 * What the builder session is told when the voice plans parts (phase 8 decision 11): what the learner asked, what the
 * voice is saying aloud, and the parts to build in order. The builder is never heard, so it gets no speaking task.
 */
export function describePartsForBuilder(parts: readonly PartPlan[], learnerWords: string, voiceSaid: string): string {
  const said = voiceSaid.trim();
  return [
    `[The learner said: "${learnerWords.trim()}"]`,
    ...(said ? [`[Synapse's voice is saying aloud: "${said.length > VOICE_SAID_CHARS ? `…${said.slice(-VOICE_SAID_CHARS)}` : said}"]`] : []),
    "Build these parts in this order, each as one box whose id is the part's id. The voice shows each part as it gets to it, so build the first one first:",
    ...parts.map((part, index) => `${index + 1}. ${part.id} (${part.title}): ${part.shows}`),
  ].join("\n");
}
