/** FNV-1a hash of a string: the same seed always gives the same number, on the server and in the browser. */
export function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash;
}

/** A copy of `items` in an order fixed by `seed` (Fisher-Yates driven by xorshift), so a render never reorders them. */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  const out = [...items];
  let h = hashSeed(seed);
  for (let i = out.length - 1; i > 0; i--) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const j = Math.abs(h) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
