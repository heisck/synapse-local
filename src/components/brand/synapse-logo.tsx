/**
 * The Synapse logo mark (the mascot's head), ported from Synapse (`SynapseLogo.tsx` + `mascotMark.ts`).
 */

const MARK_COLORS = {
  headBorder: "#2b3e73",
  headFill: "#d5dce6",
  headCrease: "#a3b5c9",
  eyePupil: "#1a1f2c",
  eyeHighlight: "#ffffff",
  eyebrow: "#2b3e73",
  nose: "#94a6bb",
  mouth: "#2b3e73",
  blush: "#a3b5c9",
} as const;

const LOBES: ReadonlyArray<readonly [number, number, number]> = [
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

export function SynapseLogo({
  className = "h-7 w-7",
  title = "Synapse",
}: {
  className?: string;
  /** Pass `""` when rendered beside the visible Synapse wordmark. */
  title?: string;
}) {
  return (
    <svg
      viewBox="90 -45 420 420"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <g fill={MARK_COLORS.headBorder}>
        {LOBES.map(([cx, cy, r], index) => (
          <circle key={`b-${index}`} cx={cx} cy={cy} r={r} />
        ))}
      </g>
      <g fill={MARK_COLORS.headFill}>
        {LOBES.map(([cx, cy, r], index) => (
          <circle key={`f-${index}`} cx={cx} cy={cy} r={r - 12} />
        ))}
      </g>
      <g fill="none" stroke={MARK_COLORS.headCrease} strokeLinecap="round">
        <path d="M 300,85 Q 295,115 300,135" strokeWidth={5} opacity={0.6} />
        <path d="M 230,120 A 30,30 0 0,1 255,95" strokeWidth={4} opacity={0.5} />
        <path d="M 370,120 A 30,30 0 0,0 345,95" strokeWidth={4} opacity={0.5} />
        <path d="M 195,170 A 30,30 0 0,1 215,205" strokeWidth={4} opacity={0.5} />
        <path d="M 405,170 A 30,30 0 0,0 385,205" strokeWidth={4} opacity={0.5} />
      </g>
      <ellipse cx={235} cy={205} rx={16} ry={10} fill={MARK_COLORS.blush} opacity={0.6} />
      <ellipse cx={365} cy={205} rx={16} ry={10} fill={MARK_COLORS.blush} opacity={0.6} />
      <g fill={MARK_COLORS.eyePupil}>
        <circle cx={260} cy={180} r={15} />
        <circle cx={340} cy={180} r={15} />
      </g>
      <g fill={MARK_COLORS.eyeHighlight}>
        <circle cx={265} cy={174} r={5} />
        <circle cx={256} cy={184} r={2.5} />
        <circle cx={345} cy={174} r={5} />
        <circle cx={336} cy={184} r={2.5} />
      </g>
      <g fill="none" stroke={MARK_COLORS.eyebrow} strokeWidth={4} strokeLinecap="round">
        <path d="M 245,145 Q 255,135 270,140" />
        <path d="M 330,140 Q 345,135 355,145" />
      </g>
      <path
        d="M 297,192 Q 300,197 303,192"
        fill="none"
        stroke={MARK_COLORS.nose}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <path
        d="M 283,212 Q 300,225 317,212"
        fill="none"
        stroke={MARK_COLORS.mouth}
        strokeWidth={4}
        strokeLinecap="round"
      />
    </svg>
  );
}
