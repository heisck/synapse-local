/**
 * A failed turn's message, made short enough for a toast (owner, 2026-12-12: Codex's usage-limit message, with two
 * long links in it, filled the top of the board in red and pushed it down). A usage or rate limit says which account
 * and when to try again; links are cut to their site. The full message stays in the console ("[voice-mode] turn failed").
 */

/** Limit wording only: a bare "quota" or "429" also turns up in file names, line numbers and ordinary errors. */
const LIMIT = /usage limit|rate[ -]?limit|too many requests|(?:status|code|error|http)[ :]*429\b|quota (?:exceeded|reached|exhausted)|(?:exceeded|reached) (?:your |the )?(?:\w+ )?quota|insufficient_quota|resource[_ ]exhausted|credit balance|out of credits/i;
const URL = /\bhttps?:\/\/[^\s)]+/gi;
const RETRY = /try again ((?:at|in|after) [^.,;()]+)/i;
/** Longest toast text; past it the message is cut at a word. */
const MAX_CHARS = 220;

export interface TurnErrorNotice {
  /** What the toast says. */
  text: string;
  /** A usage or rate limit: the learner has to wait or change model, not just ask again. */
  limit: boolean;
}

function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(" ") > max / 2 ? cut.lastIndexOf(" ") : max).trimEnd()}…`;
}

/** `providerName` names the account in a limit message ("Codex"). */
export function describeTurnError(message: string, providerName?: string): TurnErrorNotice {
  const plain = message.replace(/\s+/g, " ").trim();
  if (LIMIT.test(plain)) {
    const retry = plain.match(RETRY)?.[1]?.trim();
    const who = providerName ? `Your ${providerName} account` : "Your AI account";
    return { text: `${who} hit its usage limit. ${retry ? `Try again ${retry}, or pick another model.` : "Wait a while, or pick another model."}`, limit: true };
  }
  const withoutLinks = plain.replace(URL, (link) => {
    try {
      return new globalThis.URL(link).hostname;
    } catch {
      return "a link";
    }
  });
  return { text: cutAtWord(withoutLinks || "Voice reply failed. Please try again.", MAX_CHARS), limit: false };
}
