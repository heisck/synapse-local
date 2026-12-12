import type { PartPlan } from "@/lib/tools/workspace-tools";

/**
 * The voice's words the builder sees: the latest two or three sentences, enough to match its terms. The parts already
 * say what each box shows, so 800 chars mostly repeated them (Neon and Astra token review, 2026-12-12).
 */
const VOICE_SAID_CHARS = 320;

/**
 * What the builder session is told when the voice plans parts (phase 8 decision 11): what the learner asked, what the
 * voice is saying aloud, and the parts to build in order. The builder is never heard, so it gets no speaking task.
 */
export function describePartsForBuilder(parts: readonly PartPlan[], learnerWords: string, voiceSaid: string, continued = false): string {
  const said = voiceSaid.trim();
  return [
    // A chained lesson reply keeps the learner's own words: the app's "(Not spoken: …)" nudge read as the learner's
    // request and cost the builder ~300 chars a part plan (p4g).
    learnerWords.trim()
      ? `[The learner said: "${learnerWords.trim()}"${continued ? "; the lesson is going on from there" : ""}]`
      : "[The lesson is going on from the last part; the learner has not spoken since]",
    ...(said ? [`[Synapse's voice is saying aloud: "${said.length > VOICE_SAID_CHARS ? `…${said.slice(-VOICE_SAID_CHARS)}` : said}"]`] : []),
    "Build these parts in this order, each as one box whose id is the part's id. The voice shows each part as it gets to it, so build the first one first:",
    ...parts.map((part, index) => `${index + 1}. ${part.id} (${part.title}): ${part.shows}`),
  ].join("\n");
}
