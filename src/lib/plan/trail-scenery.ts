export type SkyCelestial =
  | "sun-rays"
  | "sun-soft"
  | "sun-horizon"
  | "crescent-stars"
  | "balloon-sky"
  | "kite-breeze"
  | "comet-arc";

export type FloraStyle =
  | "meadow-oak"
  | "alpine-pine"
  | "coastal-palm"
  | "blossom-grove"
  | "cypress-windmill"
  | "bamboo-mist"
  | "mesa-cactus"
  | "lighthouse-cove";

export type BirdStyle = "flock-v" | "gulls" | "swallows" | "gliders";

export interface TrailWorldTheme {
  id: string;
  name: string;
  celestial: SkyCelestial;
  flora: FloraStyle;
  birds: BirdStyle;
  /** Hue accent blended softly into sky & hills while obeying light/dark surface tokens. */
  skyTint: string;
  sunColor: string;
  foliageTint: string;
  hillCount: 2 | 3;
  cloudDensity: number;
  birdCount: number;
  wavePhaseOffset: number;
}

/**
 * 28 distinct, hand-curated SVG scenic trail worlds.
 * Every uploaded document deterministically receives its own unique world from its SHA-256 fingerprint
 * so opening Plan Mode on different slide decks always feels fresh, alive, and theme-consistent.
 */
export const TRAIL_WORLDS: readonly TrailWorldTheme[] = [
  { id: "sunlit-meadow", name: "Sunlit Meadow", celestial: "sun-rays", flora: "meadow-oak", birds: "flock-v", skyTint: "#38bdf8", sunColor: "#fbbf24", foliageTint: "#10b981", hillCount: 3, cloudDensity: 4, birdCount: 5, wavePhaseOffset: 0.0 },
  { id: "alpine-pine-ridge", name: "Alpine Pine Ridge", celestial: "sun-soft", flora: "alpine-pine", birds: "swallows", skyTint: "#60a5fa", sunColor: "#fde047", foliageTint: "#059669", hillCount: 3, cloudDensity: 5, birdCount: 4, wavePhaseOffset: 0.4 },
  { id: "coastal-breeze", name: "Coastal Breeze", celestial: "sun-rays", flora: "coastal-palm", birds: "gulls", skyTint: "#0ea5e9", sunColor: "#f59e0b", foliageTint: "#14b8a6", hillCount: 2, cloudDensity: 4, birdCount: 6, wavePhaseOffset: 0.8 },
  { id: "blossom-valley", name: "Blossom Valley", celestial: "sun-horizon", flora: "blossom-grove", birds: "swallows", skyTint: "#f472b6", sunColor: "#fb923c", foliageTint: "#ec4899", hillCount: 3, cloudDensity: 4, birdCount: 5, wavePhaseOffset: 1.2 },
  { id: "windmill-downs", name: "Windmill Downs", celestial: "balloon-sky", flora: "cypress-windmill", birds: "flock-v", skyTint: "#38bdf8", sunColor: "#facc15", foliageTint: "#22c55e", hillCount: 3, cloudDensity: 5, birdCount: 4, wavePhaseOffset: 1.6 },
  { id: "misty-bamboo-peaks", name: "Misty Bamboo Peaks", celestial: "sun-horizon", flora: "bamboo-mist", birds: "gliders", skyTint: "#2dd4bf", sunColor: "#fcd34d", foliageTint: "#0d9488", hillCount: 3, cloudDensity: 6, birdCount: 4, wavePhaseOffset: 2.0 },
  { id: "terracotta-mesa", name: "Terracotta Mesa", celestial: "sun-rays", flora: "mesa-cactus", birds: "gliders", skyTint: "#fb923c", sunColor: "#f59e0b", foliageTint: "#d97706", hillCount: 2, cloudDensity: 3, birdCount: 3, wavePhaseOffset: 2.4 },
  { id: "harbor-lighthouse", name: "Harbor Lighthouse", celestial: "sun-soft", flora: "lighthouse-cove", birds: "gulls", skyTint: "#0284c7", sunColor: "#fde047", foliageTint: "#0ea5e9", hillCount: 2, cloudDensity: 5, birdCount: 7, wavePhaseOffset: 2.8 },
  { id: "kite-meadow", name: "Kite Meadow", celestial: "kite-breeze", flora: "meadow-oak", birds: "swallows", skyTint: "#34d399", sunColor: "#fbbf24", foliageTint: "#16a34a", hillCount: 3, cloudDensity: 5, birdCount: 5, wavePhaseOffset: 0.2 },
  { id: "starlit-highlands", name: "Starlit Highlands", celestial: "crescent-stars", flora: "alpine-pine", birds: "gliders", skyTint: "#818cf8", sunColor: "#fef08a", foliageTint: "#047857", hillCount: 3, cloudDensity: 4, birdCount: 3, wavePhaseOffset: 0.6 },
  { id: "emerald-archipelago", name: "Emerald Archipelago", celestial: "sun-soft", flora: "coastal-palm", birds: "gulls", skyTint: "#22d3ee", sunColor: "#fbbf24", foliageTint: "#10b981", hillCount: 2, cloudDensity: 4, birdCount: 6, wavePhaseOffset: 1.0 },
  { id: "sakura-hills", name: "Sakura Hills", celestial: "kite-breeze", flora: "blossom-grove", birds: "flock-v", skyTint: "#c084fc", sunColor: "#fda4af", foliageTint: "#f472b6", hillCount: 3, cloudDensity: 5, birdCount: 5, wavePhaseOffset: 1.4 },
  { id: "tuscan-cypress", name: "Tuscan Cypress", celestial: "sun-horizon", flora: "cypress-windmill", birds: "swallows", skyTint: "#fbbf24", sunColor: "#f97316", foliageTint: "#15803d", hillCount: 3, cloudDensity: 3, birdCount: 4, wavePhaseOffset: 1.8 },
  { id: "jade-river-bamboo", name: "Jade River Bamboo", celestial: "crescent-stars", flora: "bamboo-mist", birds: "flock-v", skyTint: "#14b8a6", sunColor: "#fde68a", foliageTint: "#059669", hillCount: 3, cloudDensity: 5, birdCount: 4, wavePhaseOffset: 2.2 },
  { id: "amber-canyon", name: "Amber Canyon", celestial: "sun-horizon", flora: "mesa-cactus", birds: "flock-v", skyTint: "#f59e0b", sunColor: "#fb7185", foliageTint: "#b45309", hillCount: 2, cloudDensity: 3, birdCount: 4, wavePhaseOffset: 2.6 },
  { id: "compass-cove", name: "Compass Cove", celestial: "balloon-sky", flora: "lighthouse-cove", birds: "gulls", skyTint: "#38bdf8", sunColor: "#fcd34d", foliageTint: "#0284c7", hillCount: 2, cloudDensity: 4, birdCount: 6, wavePhaseOffset: 3.0 },
  { id: "balloon-festival", name: "Balloon Festival", celestial: "balloon-sky", flora: "meadow-oak", birds: "flock-v", skyTint: "#60a5fa", sunColor: "#fbbf24", foliageTint: "#22c55e", hillCount: 3, cloudDensity: 6, birdCount: 5, wavePhaseOffset: 0.3 },
  { id: "aurora-fjords", name: "Aurora Fjords", celestial: "comet-arc", flora: "alpine-pine", birds: "gliders", skyTint: "#2dd4bf", sunColor: "#a7f3d0", foliageTint: "#0f766e", hillCount: 3, cloudDensity: 3, birdCount: 3, wavePhaseOffset: 0.7 },
  { id: "golden-oasis", name: "Golden Oasis", celestial: "sun-horizon", flora: "coastal-palm", birds: "gulls", skyTint: "#fbbf24", sunColor: "#f97316", foliageTint: "#16a34a", hillCount: 2, cloudDensity: 3, birdCount: 5, wavePhaseOffset: 1.1 },
  { id: "twilight-orchard", name: "Twilight Orchard", celestial: "crescent-stars", flora: "blossom-grove", birds: "swallows", skyTint: "#a78bfa", sunColor: "#fde68a", foliageTint: "#e879f9", hillCount: 3, cloudDensity: 4, birdCount: 4, wavePhaseOffset: 1.5 },
  { id: "saffron-hills", name: "Saffron Hills", celestial: "sun-rays", flora: "cypress-windmill", birds: "flock-v", skyTint: "#facc15", sunColor: "#f59e0b", foliageTint: "#65a30d", hillCount: 3, cloudDensity: 4, birdCount: 5, wavePhaseOffset: 1.9 },
  { id: "cloudbreak-bamboo", name: "Cloudbreak Bamboo", celestial: "kite-breeze", flora: "bamboo-mist", birds: "swallows", skyTint: "#38bdf8", sunColor: "#fef08a", foliageTint: "#10b981", hillCount: 3, cloudDensity: 6, birdCount: 6, wavePhaseOffset: 2.3 },
  { id: "comet-desert", name: "Comet Desert", celestial: "comet-arc", flora: "mesa-cactus", birds: "gliders", skyTint: "#818cf8", sunColor: "#fcd34d", foliageTint: "#d97706", hillCount: 2, cloudDensity: 2, birdCount: 3, wavePhaseOffset: 2.7 },
  { id: "sapphire-bay", name: "Sapphire Bay", celestial: "kite-breeze", flora: "lighthouse-cove", birds: "gulls", skyTint: "#2563eb", sunColor: "#fde047", foliageTint: "#0d9488", hillCount: 2, cloudDensity: 5, birdCount: 7, wavePhaseOffset: 0.5 },
  { id: "solstice-grove", name: "Solstice Grove", celestial: "comet-arc", flora: "meadow-oak", birds: "swallows", skyTint: "#34d399", sunColor: "#fde047", foliageTint: "#059669", hillCount: 3, cloudDensity: 4, birdCount: 5, wavePhaseOffset: 0.9 },
  { id: "evergreen-summit", name: "Evergreen Summit", celestial: "balloon-sky", flora: "alpine-pine", birds: "flock-v", skyTint: "#0ea5e9", sunColor: "#fbbf24", foliageTint: "#15803d", hillCount: 3, cloudDensity: 5, birdCount: 4, wavePhaseOffset: 1.3 },
  { id: "coral-lagoon", name: "Coral Lagoon", celestial: "comet-arc", flora: "coastal-palm", birds: "gulls", skyTint: "#f472b6", sunColor: "#fde047", foliageTint: "#14b8a6", hillCount: 2, cloudDensity: 4, birdCount: 6, wavePhaseOffset: 1.7 },
  { id: "lantern-terrace", name: "Lantern Terrace", celestial: "crescent-stars", flora: "cypress-windmill", birds: "gliders", skyTint: "#6366f1", sunColor: "#fbbf24", foliageTint: "#10b981", hillCount: 3, cloudDensity: 4, birdCount: 4, wavePhaseOffset: 2.1 },
];

/** Deterministically maps any document fingerprint (or title) to one of the 28 distinct scenic trail worlds. */
export function pickTrailWorld(seed: string): TrailWorldTheme {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % TRAIL_WORLDS.length;
  return TRAIL_WORLDS[index] ?? TRAIL_WORLDS[0];
}
