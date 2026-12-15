import { hashSeed } from "@/lib/seeded-shuffle";

/** The lobes of the mascot's head, as [cx, cy, r] in the mascot rig's own coordinates. */
const HEAD_LOBES: ReadonlyArray<readonly [number, number, number]> = [
  [260, 80, 67],
  [340, 80, 67],
  [180, 120, 67],
  [420, 120, 67],
  [170, 190, 62],
  [430, 190, 62],
  [210, 245, 62],
  [390, 245, 62],
  [300, 260, 57],
  [300, 160, 102],
];
/** The brain folds, eyes and smile, as line art in the same coordinates, so the outline reads as the mascot. */
const FACE_LINES = [
  "M 300,85 Q 295,115 300,135",
  "M 230,120 A 30,30 0 0,1 255,95",
  "M 370,120 A 30,30 0 0,0 345,95",
  "M 195,170 A 30,30 0 0,1 215,205",
  "M 405,170 A 30,30 0 0,0 385,205",
  "M 245,145 Q 255,135 270,140",
  "M 330,140 Q 345,135 355,145",
  "M 283,212 Q 300,225 317,212",
] as const;
const EYES: ReadonlyArray<readonly [number, number]> = [
  [260, 180],
  [340, 180],
];
/** The head's bounding box in rig coordinates, with room for the outline. */
const HEAD_BOX = { x: 96, y: 4, width: 408, height: 326 } as const;
const OUTLINE_WIDTH = 10;
/** One head roughly every this many pixels along the trail. */
const HEAD_SPACING_X = 340;

interface PlacedHead {
  x: number;
  y: number;
  width: number;
  rotate: number;
  opacity: number;
}

/** Steps a 32-bit xorshift so every map gets its own fixed scatter of heads. */
function nextRandom(state: { h: number }): number {
  state.h ^= state.h << 13;
  state.h ^= state.h >>> 17;
  state.h ^= state.h << 5;
  return (state.h >>> 0) / 0x1_0000_0000;
}

/**
 * Places outline heads along the trail, alternating above and below its middle, with sizes, tilts and
 * strengths fixed by `seed` so the same course always draws the same backdrop.
 */
export function placeBackdropHeads(width: number, height: number, seed: string): PlacedHead[] {
  const state = { h: hashSeed(seed) || 1 };
  const heads: PlacedHead[] = [];
  const count = Math.max(2, Math.round(width / HEAD_SPACING_X));
  const step = width / count;
  for (let i = 0; i < count; i++) {
    const headWidth = 150 + nextRandom(state) * 130;
    const headHeight = (headWidth * HEAD_BOX.height) / HEAD_BOX.width;
    const above = i % 2 === 0;
    const band = above ? height * 0.04 : height * 0.62;
    heads.push({
      x: Math.round(i * step + nextRandom(state) * Math.max(0, step - headWidth)),
      y: Math.round(Math.min(height - headHeight, band + nextRandom(state) * height * 0.12)),
      width: Math.round(headWidth),
      rotate: Math.round((nextRandom(state) - 0.5) * 28),
      opacity: Number((0.07 + nextRandom(state) * 0.05).toFixed(3)),
    });
  }
  return heads;
}

/**
 * The Plan trail's backdrop: faint outlines of the mascot's head scattered behind the road. The outer
 * edge is the outlined shape minus the filled shape, with the brain folds and face as thin lines, all in
 * the theme's primary colour, so it reads as a quiet silhouette in light and dark themes.
 */
export function PlanTrailBackdrop({ width, height, seed }: { width: number; height: number; seed: string }) {
  const heads = placeBackdropHeads(width, height, seed);
  const lobes = HEAD_LOBES.map(([cx, cy, r]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} />);
  return (
    <g data-trail-backdrop style={{ color: "var(--primary)" }}>
      <defs>
        <mask
          id="synapse-head-outline"
          maskUnits="userSpaceOnUse"
          x={HEAD_BOX.x}
          y={HEAD_BOX.y}
          width={HEAD_BOX.width}
          height={HEAD_BOX.height}
        >
          <g fill="white" stroke="white" strokeWidth={OUTLINE_WIDTH}>
            {lobes}
          </g>
          <g fill="black">{lobes}</g>
        </mask>
        <symbol
          id="synapse-head-silhouette"
          viewBox={`${HEAD_BOX.x} ${HEAD_BOX.y} ${HEAD_BOX.width} ${HEAD_BOX.height}`}
        >
          <rect {...HEAD_BOX} fill="currentColor" mask="url(#synapse-head-outline)" />
          <g fill="none" stroke="currentColor" strokeWidth={OUTLINE_WIDTH / 2} strokeLinecap="round">
            {FACE_LINES.map((d) => (
              <path key={d} d={d} />
            ))}
            {EYES.map(([cx, cy]) => (
              <circle key={cx} cx={cx} cy={cy} r={13} />
            ))}
          </g>
        </symbol>
      </defs>
      {heads.map((head, index) => {
        const headHeight = Math.round((head.width * HEAD_BOX.height) / HEAD_BOX.width);
        const cx = head.x + head.width / 2;
        const cy = head.y + headHeight / 2;
        return (
          <use
            key={index}
            data-backdrop-head
            href="#synapse-head-silhouette"
            x={head.x}
            y={head.y}
            width={head.width}
            height={headHeight}
            opacity={head.opacity}
            transform={`rotate(${head.rotate} ${cx} ${cy})`}
          />
        );
      })}
    </g>
  );
}

/** A fixed phase (0 to 3) for the trail's wave, so each course's road bends its own way. */
export function trailWavePhase(seed: string): number {
  return (Math.abs(hashSeed(seed)) % 31) / 10;
}
