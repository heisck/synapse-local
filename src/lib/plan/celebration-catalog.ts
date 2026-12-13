import type { CelebrationTier } from "./plan-types";

export interface CelebrationAsset {
  id: string;
  tier: CelebrationTier;
  title: string;
  caption: string;
  /** Local offline-first Google Noto Animated Emoji Lottie JSON path in `public/celebrations/`. */
  file: string;
  /** Distinct visual accent palette so celebrations look and feel genuinely varied. */
  accent: "emerald" | "amber" | "violet" | "sky" | "rose" | "orange";
  badge: string;
}

/**
 * 56 studio-crafted Lottie animations (Google Noto Animated Emoji, offline-first in `public/celebrations/`),
 * grouped into three intensity tiers:
 * - `milestone` (9): grand trophies, crowns, fireworks, rockets, graduation caps, gems for section exams & final mastery
 * - `activity` (18): party poppers, flames, lightning, bullseyes, medals, fanfare for practice & drill completions
 * - `lesson` (29): stars, lightbulbs, rainbows, magic wands, wildlife & cosmic animations for lessons & illustrations
 */
export const CELEBRATION_CATALOG: readonly CelebrationAsset[] = [
  // --- MILESTONE TIER (Section Exams & Final Course Mastery) ---
  { id: "1f3c6", tier: "milestone", title: "Golden Trophy", caption: "Section mastered — golden trophy unlocked!", file: "/celebrations/1f3c6.json", accent: "amber", badge: "SECTION CHAMPION" },
  { id: "1f451", tier: "milestone", title: "Royal Crown", caption: "Crowned master of this entire section!", file: "/celebrations/1f451.json", accent: "amber", badge: "ROYAL MASTERY" },
  { id: "1f386", tier: "milestone", title: "Sky Fireworks", caption: "Fireworks lighting up a major milestone!", file: "/celebrations/1f386.json", accent: "violet", badge: "GRAND MILESTONE" },
  { id: "1f680", tier: "milestone", title: "Rocket Launch", caption: "Liftoff — you are ready for the next frontier!", file: "/celebrations/1f680.json", accent: "sky", badge: "ORBIT REACHED" },
  { id: "1f393", tier: "milestone", title: "Honors Graduate", caption: "Module graduated with distinction!", file: "/celebrations/1f393.json", accent: "emerald", badge: "WITH HONORS" },
  { id: "1f48e", tier: "milestone", title: "Brilliant Gem", caption: "Rare diamond-tier mastery earned!", file: "/celebrations/1f48e.json", accent: "sky", badge: "RARE GEM" },
  { id: "1f947", tier: "milestone", title: "First Place Gold", caption: "Top-podium exam finish!", file: "/celebrations/1f947.json", accent: "amber", badge: "GOLD MEDALIST" },
  { id: "1faa9", tier: "milestone", title: "Spotlight Celebration", caption: "Every concept gleaming under the spotlight!", file: "/celebrations/1faa9.json", accent: "violet", badge: "BREAKTHROUGH" },
  { id: "1f38a", tier: "milestone", title: "Confetti Shower", caption: "A full confetti cascade for your mastery!", file: "/celebrations/1f38a.json", accent: "rose", badge: "MILESTONE CLEARED" },

  // --- ACTIVITY TIER (Interactive Practice & Drills) ---
  { id: "1f389", tier: "activity", title: "Party Popper", caption: "Pop! Practice drill nailed!", file: "/celebrations/1f389.json", accent: "rose", badge: "DRILL CLEARED" },
  { id: "1f525", tier: "activity", title: "Blazing Streak", caption: "Unstoppable heat on the trail!", file: "/celebrations/1f525.json", accent: "orange", badge: "ON FIRE" },
  { id: "26a1", tier: "activity", title: "Lightning Recall", caption: "Electric speed and sharp accuracy!", file: "/celebrations/26a1.json", accent: "amber", badge: "HIGH VOLTAGE" },
  { id: "1f3af", tier: "activity", title: "Dead-Center Bullseye", caption: "Every concept hit straight on target!", file: "/celebrations/1f3af.json", accent: "rose", badge: "BULLSEYE" },
  { id: "1f4af", tier: "activity", title: "Pure Precision", caption: "Locked in with crisp reasoning!", file: "/celebrations/1f4af.json", accent: "emerald", badge: "100% LOCKED IN" },
  { id: "1f4aa", tier: "activity", title: "Mental Muscle", caption: "Your problem-solving muscles just levelled up!", file: "/celebrations/1f4aa.json", accent: "orange", badge: "STRENGTH GAINED" },
  { id: "1f44f", tier: "activity", title: "Standing Ovation", caption: "Bravo — clear, independent thinking!", file: "/celebrations/1f44f.json", accent: "amber", badge: "BRAVO" },
  { id: "1f64c", tier: "activity", title: "Victory Salute", caption: "Hands up for another conquered activity!", file: "/celebrations/1f64c.json", accent: "emerald", badge: "CHALLENGE WON" },
  { id: "1f948", tier: "activity", title: "Silver Precision", caption: "Sharp, dependable mastery across the drill!", file: "/celebrations/1f948.json", accent: "sky", badge: "SILVER BADGE" },
  { id: "1f949", tier: "activity", title: "Bronze Foundation", caption: "Rock-solid practice groundwork complete!", file: "/celebrations/1f949.json", accent: "orange", badge: "SOLID GROUND" },
  { id: "1f3b8", tier: "activity", title: "Rockstar Riff", caption: "You played that challenge like a pro!", file: "/celebrations/1f3b8.json", accent: "violet", badge: "ROCKSTAR" },
  { id: "1f941", tier: "activity", title: "Victory Drumroll", caption: "Drumroll for a crisp, confident finish!", file: "/celebrations/1f941.json", accent: "rose", badge: "DRUMROLL" },
  { id: "1f3ba", tier: "activity", title: "Brass Fanfare", caption: "Sound the trumpet — practice complete!", file: "/celebrations/1f3ba.json", accent: "amber", badge: "FANFARE" },
  { id: "1f3c1", tier: "activity", title: "Checkered Flag", caption: "Crossed the practice finish line cleanly!", file: "/celebrations/1f3c1.json", accent: "emerald", badge: "FINISH LINE" },
  { id: "1f9e0", tier: "activity", title: "Deep Wiring", caption: "New neural pathways forged and tested!", file: "/celebrations/1f9e0.json", accent: "violet", badge: "SYNAPSE WIRED" },
  { id: "1f92f", tier: "activity", title: "Breakthrough Moment", caption: "Tough ideas just clicked into place!", file: "/celebrations/1f92f.json", accent: "orange", badge: "MIND EXPANDED" },
  { id: "1f929", tier: "activity", title: "Star-Struck Accuracy", caption: "Stellar reasoning across every question!", file: "/celebrations/1f929.json", accent: "amber", badge: "STELLAR" },
  { id: "1f973", tier: "activity", title: "Celebration Hats On", caption: "Another set of concepts mastered!", file: "/celebrations/1f973.json", accent: "rose", badge: "WELL PLAYED" },

  // --- LESSON TIER (Teaching Units & Worked Illustrations) ---
  { id: "1f31f", tier: "lesson", title: "Glowing Star", caption: "New mental model shining bright!", file: "/celebrations/1f31f.json", accent: "amber", badge: "CONCEPT LIT" },
  { id: "2728", tier: "lesson", title: "Clarity Sparkles", caption: "Everything crystal clear and connected!", file: "/celebrations/2728.json", accent: "violet", badge: "PURE CLARITY" },
  { id: "1f4a1", tier: "lesson", title: "Aha Lightbulb", caption: "That core intuition just switched on!", file: "/celebrations/1f4a1.json", accent: "amber", badge: "AHA MOMENT" },
  { id: "1f308", tier: "lesson", title: "Connected Arc", caption: "Every piece now bridges cleanly together!", file: "/celebrations/1f308.json", accent: "sky", badge: "BRIDGE BUILT" },
  { id: "1f388", tier: "lesson", title: "Effortless Lift", caption: "Complex slides made light and intuitive!", file: "/celebrations/1f388.json", accent: "rose", badge: "LIGHT & CLEAR" },
  { id: "1f381", tier: "lesson", title: "Skill Unwrapped", caption: "A brand-new concept added to your toolkit!", file: "/celebrations/1f381.json", accent: "emerald", badge: "UNLOCKED" },
  { id: "1f52e", tier: "lesson", title: "Crystal Insight", caption: "You can now predict how this behaves!", file: "/celebrations/1f52e.json", accent: "violet", badge: "INSIGHT" },
  { id: "1fa84", tier: "lesson", title: "Intuition Wand", caption: "You turned dry theory into working intuition!", file: "/celebrations/1fa84.json", accent: "violet", badge: "INTUITION" },
  { id: "1f3b6", tier: "lesson", title: "In Rhythm", caption: "Smooth flow from analogy to definition!", file: "/celebrations/1f3b6.json", accent: "sky", badge: "IN FLOW" },
  { id: "1f338", tier: "lesson", title: "Fresh Bloom", caption: "Understanding taking root on the trail!", file: "/celebrations/1f338.json", accent: "rose", badge: "GROWING" },
  { id: "1f98b", tier: "lesson", title: "Butterfly Shift", caption: "From unfamiliar jargon to clear mastery!", file: "/celebrations/1f98b.json", accent: "sky", badge: "TRANSFORMED" },
  { id: "1f984", tier: "lesson", title: "Rare Clarity", caption: "A standout leap in understanding!", file: "/celebrations/1f984.json", accent: "violet", badge: "RARE INSIGHT" },
  { id: "1f409", tier: "lesson", title: "Dragon Focus", caption: "Powered right through a dense topic!", file: "/celebrations/1f409.json", accent: "emerald", badge: "POWERED UP" },
  { id: "1f985", tier: "lesson", title: "Eagle Perspective", caption: "Big-picture view locked in from above!", file: "/celebrations/1f985.json", accent: "amber", badge: "HIGH VIEW" },
  { id: "1f30a", tier: "lesson", title: "Momentum Wave", caption: "Riding real learning momentum forward!", file: "/celebrations/1f30a.json", accent: "sky", badge: "MOMENTUM" },
  { id: "1fa90", tier: "lesson", title: "New Orbit", caption: "Your mental universe just expanded!", file: "/celebrations/1fa90.json", accent: "violet", badge: "EXPANDED" },
  { id: "1f970", tier: "lesson", title: "Warm Mastery", caption: "Steady, joyful progress step by step!", file: "/celebrations/1f970.json", accent: "rose", badge: "KEEP GOING" },
  { id: "1f60e", tier: "lesson", title: "Cool Confidence", caption: "Making hard ideas look effortless!", file: "/celebrations/1f60e.json", accent: "sky", badge: "EFFORTLESS" },
  { id: "1f496", tier: "lesson", title: "Sparkling Drive", caption: "Love seeing this consistency pay off!", file: "/celebrations/1f496.json", accent: "rose", badge: "DEDICATED" },
  { id: "1f31e", tier: "lesson", title: "Radiant Sun", caption: "Bright, clear grasp of the fundamentals!", file: "/celebrations/1f31e.json", accent: "amber", badge: "RADIANT" },
  { id: "1f433", tier: "lesson", title: "Big Splash", caption: "Making a serious splash in this course!", file: "/celebrations/1f433.json", accent: "sky", badge: "BIG SPLASH" },
  { id: "1f41d", tier: "lesson", title: "Focused Builder", caption: "Piece by piece, building deep mastery!", file: "/celebrations/1f41d.json", accent: "amber", badge: "STEADY BUILD" },
  { id: "1f340", tier: "lesson", title: "Skill Over Luck", caption: "True comprehension beats guessing every time!", file: "/celebrations/1f340.json", accent: "emerald", badge: "EARNED" },
  { id: "1f618", tier: "lesson", title: "Chef's Kiss", caption: "Clean understanding from start to finish!", file: "/celebrations/1f618.json", accent: "rose", badge: "CLEAN FINISH" },
  { id: "1f60d", tier: "lesson", title: "Admirable Grasp", caption: "That worked example landed cleanly!", file: "/celebrations/1f60d.json", accent: "rose", badge: "NAILED IT" },
  { id: "1f63b", tier: "lesson", title: "Curious Mind", caption: "Curiosity turned into lasting knowledge!", file: "/celebrations/1f63b.json", accent: "orange", badge: "CURIOUS MIND" },
  { id: "2b50", tier: "lesson", title: "Gold Star", caption: "Another step locked into memory!", file: "/celebrations/2b50.json", accent: "amber", badge: "STAR EARNED" },
  { id: "2764_fe0f", tier: "lesson", title: "Heart of Learning", caption: "Real understanding beats rote memorization!", file: "/celebrations/2764_fe0f.json", accent: "rose", badge: "CORE GRASP" },
  { id: "1f9e1", tier: "lesson", title: "Warm Spark", caption: "Ready for the next link on the trail!", file: "/celebrations/1f9e1.json", accent: "orange", badge: "NEXT READY" },
];

/**
 * Picks a distinct studio Lottie celebration for a completed node without repeating back-to-back.
 * Uses the tier's dedicated pool (`milestone`, `activity`, or `lesson`) and rotates cleanly by slot.
 */
export function pickCelebration(tier: CelebrationTier, slot: number): CelebrationAsset {
  const pool = CELEBRATION_CATALOG.filter((item) => item.tier === tier);
  const safeSlot = Number.isSafeInteger(slot) && slot >= 0 ? slot : 0;
  return pool[safeSlot % pool.length] ?? CELEBRATION_CATALOG[0];
}
