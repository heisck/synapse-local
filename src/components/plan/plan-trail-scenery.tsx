"use client";

import type { BirdStyle, FloraStyle, SkyCelestial, TrailWorldTheme } from "@/lib/plan/trail-scenery";

function renderCelestial(kind: SkyCelestial, x: number, y: number, sunColor: string, glowId: string) {
  switch (kind) {
    case "sun-rays":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <circle cx="0" cy="0" r="88" fill={`url(#${glowId})`} />
          {Array.from({ length: 12 }, (_, i) => {
            const angle = (i * 30 * Math.PI) / 180;
            return (
              <line
                key={i}
                x1={Math.cos(angle) * 33}
                y1={Math.sin(angle) * 33}
                x2={Math.cos(angle) * 48}
                y2={Math.sin(angle) * 48}
                stroke={sunColor}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeOpacity="0.42"
              />
            );
          })}
          <circle cx="0" cy="0" r="24" fill={sunColor} fillOpacity="0.86" />
          <circle cx="-6" cy="-6" r="9" fill="#ffffff" fillOpacity="0.28" />
        </g>
      );

    case "sun-soft":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <circle cx="0" cy="0" r="96" fill={`url(#${glowId})`} />
          <circle cx="0" cy="0" r="26" fill={sunColor} fillOpacity="0.82" />
          <circle cx="-6" cy="-6" r="10" fill="#ffffff" fillOpacity="0.26" />
        </g>
      );

    case "sun-horizon":
      return (
        <g transform={`translate(${x}, ${y + 26})`}>
          <circle cx="0" cy="0" r="110" fill={`url(#${glowId})`} />
          <circle cx="0" cy="0" r="30" fill={sunColor} fillOpacity="0.78" />
        </g>
      );

    case "crescent-stars":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <circle cx="0" cy="0" r="82" fill={`url(#${glowId})`} />
          <path
            d="M 8 -23 A 24 24 0 1 0 23 13 A 19 19 0 1 1 8 -23 Z"
            fill={sunColor}
            fillOpacity="0.88"
          />
          {[
            [-68, -14, 2.2],
            [-42, 26, 1.6],
            [46, -24, 2.0],
            [74, 10, 1.5],
            [24, 34, 1.4],
          ].map(([sx, sy, sr], idx) => (
            <circle key={idx} cx={sx} cy={sy} r={sr} fill={sunColor} fillOpacity="0.72" />
          ))}
        </g>
      );

    case "balloon-sky":
      return (
        <g>
          {renderCelestial("sun-soft", x - 90, y, sunColor, glowId)}
          {[
            { bx: x + 46, by: y + 18, sc: 0.9, col: "var(--primary)" },
            { bx: x + 130, by: y - 8, sc: 0.66, col: sunColor },
          ].map((b, idx) => (
            <g key={idx} transform={`translate(${b.bx}, ${b.by}) scale(${b.sc})`}>
              <path
                d="M 0 -22 C 16 -22, 22 -8, 16 6 C 12 14, 6 20, 4 24 L -4 24 C -6 20, -12 14, -16 6 C -22 -8, -16 -22, 0 -22 Z"
                fill={b.col}
                fillOpacity="0.62"
              />
              <path d="M 0 -22 C 6 -20, 8 -2, 3 24 M 0 -22 C -6 -20, -8 -2, -3 24" fill="none" stroke="#ffffff" strokeOpacity="0.32" strokeWidth="1.3" />
              <line x1="-3" y1="24" x2="-3" y2="30" stroke="var(--muted-foreground)" strokeOpacity="0.5" strokeWidth="1" />
              <line x1="3" y1="24" x2="3" y2="30" stroke="var(--muted-foreground)" strokeOpacity="0.5" strokeWidth="1" />
              <rect x="-5" y="30" width="10" height="6" rx="1.5" fill="var(--muted-foreground)" fillOpacity="0.55" />
            </g>
          ))}
        </g>
      );

    case "kite-breeze":
      return (
        <g>
          {renderCelestial("sun-rays", x - 80, y, sunColor, glowId)}
          <g transform={`translate(${x + 56}, ${y + 12}) rotate(-18)`}>
            <polygon points="0,-18 14,0 0,20 -14,0" fill="var(--primary)" fillOpacity="0.68" />
            <polygon points="0,-18 14,0 0,0" fill={sunColor} fillOpacity="0.62" />
            <path d="M 0 20 Q 10 34, -4 48 T 4 72" fill="none" stroke="var(--muted-foreground)" strokeOpacity="0.45" strokeWidth="1.5" />
            <circle cx="4" cy="34" r="2.2" fill={sunColor} fillOpacity="0.7" />
            <circle cx="-2" cy="50" r="2.2" fill="var(--primary)" fillOpacity="0.7" />
          </g>
        </g>
      );

    case "comet-arc":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <path d="M -95 28 Q -30 -8, 42 -22" fill="none" stroke={sunColor} strokeWidth="4" strokeLinecap="round" strokeOpacity="0.28" />
          <path d="M -68 18 Q -18 -5, 42 -22" fill="none" stroke={sunColor} strokeWidth="2" strokeLinecap="round" strokeOpacity="0.58" />
          <circle cx="44" cy="-22" r="34" fill={`url(#${glowId})`} />
          <circle cx="44" cy="-22" r="7" fill={sunColor} fillOpacity="0.92" />
          {[
            [-110, -18, 2],
            [-28, 30, 1.7],
            [86, 6, 2.2],
          ].map(([sx, sy, sr], idx) => (
            <circle key={idx} cx={sx} cy={sy} r={sr} fill={sunColor} fillOpacity="0.58" />
          ))}
        </g>
      );
  }
}

function renderBird(style: BirdStyle, x: number, y: number, scale: number) {
  if (style === "gulls") {
    return (
      <g transform={`translate(${x}, ${y}) scale(${scale})`}>
        <path
          d="M -14 2 Q -7 -7, 0 0 Q 7 -7, 14 2"
          fill="none"
          stroke="var(--foreground)"
          strokeOpacity="0.34"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </g>
    );
  }
  if (style === "gliders") {
    return (
      <g transform={`translate(${x}, ${y}) scale(${scale})`}>
        <path
          d="M -16 3 C -9 -5, -3 -5, 0 0 C 3 -5, 9 -5, 16 3 C 10 0, 4 0, 0 3 C -4 0, -10 0, -16 3 Z"
          fill="var(--foreground)"
          fillOpacity="0.26"
        />
      </g>
    );
  }
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <path
        d="M -11 2 Q -5 -5, 0 1 Q 5 -5, 11 2"
        fill="none"
        stroke="var(--foreground)"
        strokeOpacity="0.34"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </g>
  );
}

function renderCloud(x: number, y: number, scale: number) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <path
        d="M -36 6 C -46 6, -50 -6, -38 -10 C -36 -24, -18 -30, -6 -20 C 4 -32, 26 -28, 30 -12 C 44 -12, 48 6, 34 6 Z"
        fill="var(--foreground)"
        fillOpacity="0.065"
      />
      <path
        d="M -34 3 C -43 3, -47 -8, -36 -11 C -34 -24, -17 -29, -6 -20 C 4 -31, 24 -27, 28 -12 C 41 -12, 45 3, 32 3 Z"
        fill="var(--card)"
        fillOpacity="0.58"
      />
    </g>
  );
}

/** Eight detailed, multi-layered SVG flora & landmark families softly grounded with zero hard terrain seams. */
function renderFloraGroup(style: FloraStyle, x: number, y: number, scale: number, tint: string) {
  switch (style) {
    case "meadow-oak":
      return (
        <g transform={`translate(${x}, ${y}) scale(${scale})`}>
          <ellipse cx="0" cy="34" rx="40" ry="8" fill="var(--foreground)" fillOpacity="0.08" />
          <path d="M -6 34 C -5 18, -4 6, -3 -6 L 3 -6 C 4 6, 5 18, 7 34 Z" fill="var(--muted-foreground)" fillOpacity="0.48" />
          <path d="M -2 6 L -14 -4 M 2 2 L 15 -8" stroke="var(--muted-foreground)" strokeOpacity="0.42" strokeWidth="3" strokeLinecap="round" />
          <circle cx="-18" cy="-12" r="21" fill={tint} fillOpacity="0.24" />
          <circle cx="19" cy="-10" r="19" fill={tint} fillOpacity="0.22" />
          <circle cx="0" cy="-26" r="24" fill={tint} fillOpacity="0.30" />
          <circle cx="-9" cy="-28" r="14" fill={tint} fillOpacity="0.18" />
          <circle cx="10" cy="-18" r="13" fill="#ffffff" fillOpacity="0.10" />
          <ellipse cx="-26" cy="28" rx="14" ry="8" fill={tint} fillOpacity="0.22" />
          <ellipse cx="26" cy="30" rx="10" ry="5" fill="var(--muted-foreground)" fillOpacity="0.18" />
        </g>
      );

    case "alpine-pine":
      return (
        <g transform={`translate(${x}, ${y}) scale(${scale})`}>
          <ellipse cx="0" cy="34" rx="34" ry="7" fill="var(--foreground)" fillOpacity="0.09" />
          <g transform="translate(30, 8) scale(0.68)">
            <rect x="-3" y="14" width="6" height="16" rx="2" fill="var(--muted-foreground)" fillOpacity="0.42" />
            <polygon points="0,-30 -20,2 20,2" fill={tint} fillOpacity="0.25" />
            <polygon points="0,-16 -24,18 24,18" fill={tint} fillOpacity="0.30" />
          </g>
          <rect x="-4" y="14" width="8" height="20" rx="2.5" fill="var(--muted-foreground)" fillOpacity="0.48" />
          <polygon points="0,-46 -18,-14 18,-14" fill={tint} fillOpacity="0.38" />
          <polygon points="0,-30 -25,4 25,4" fill={tint} fillOpacity="0.32" />
          <polygon points="0,-14 -30,20 30,20" fill={tint} fillOpacity="0.26" />
          <polygon points="0,-46 -18,-14 0,-14" fill="#ffffff" fillOpacity="0.10" />
          <polygon points="0,-30 -25,4 0,4" fill="#ffffff" fillOpacity="0.08" />
        </g>
      );

    case "coastal-palm":
      return (
        <g transform={`translate(${x}, ${y}) scale(${scale})`}>
          <ellipse cx="4" cy="34" rx="38" ry="7" fill="var(--foreground)" fillOpacity="0.08" />
          <path d="M -8 34 Q -12 4, 4 -24" fill="none" stroke="var(--muted-foreground)" strokeOpacity="0.52" strokeWidth="7" strokeLinecap="round" />
          <path d="M 4 -24 Q -20 -36, -34 -18 Q -16 -22, 4 -24 Z" fill={tint} fillOpacity="0.38" />
          <path d="M 4 -24 Q -10 -46, -26 -38 Q -8 -32, 4 -24 Z" fill={tint} fillOpacity="0.30" />
          <path d="M 4 -24 Q 26 -42, 40 -22 Q 20 -26, 4 -24 Z" fill={tint} fillOpacity="0.36" />
          <path d="M 4 -24 Q 28 -26, 36 -6 Q 18 -14, 4 -24 Z" fill={tint} fillOpacity="0.28" />
          <path d="M 4 -24 Q -24 -18, -28 -2 Q -12 -12, 4 -24 Z" fill={tint} fillOpacity="0.26" />
          <circle cx="0" cy="-20" r="3.5" fill="var(--muted-foreground)" fillOpacity="0.46" />
          <circle cx="7" cy="-19" r="3.5" fill="var(--muted-foreground)" fillOpacity="0.42" />
        </g>
      );

    case "blossom-grove":
      return (
        <g transform={`translate(${x}, ${y}) scale(${scale})`}>
          <ellipse cx="0" cy="34" rx="38" ry="7" fill="var(--foreground)" fillOpacity="0.07" />
          <path d="M -5 34 Q -2 12, 0 -8 M -1 8 Q -14 -2, -22 -10 M 1 4 Q 16 -4, 24 -12" fill="none" stroke="var(--muted-foreground)" strokeOpacity="0.48" strokeWidth="5.5" strokeLinecap="round" />
          <circle cx="-18" cy="-14" r="18" fill={tint} fillOpacity="0.24" />
          <circle cx="18" cy="-14" r="17" fill={tint} fillOpacity="0.22" />
          <circle cx="0" cy="-26" r="22" fill={tint} fillOpacity="0.30" />
          <circle cx="-8" cy="-24" r="10" fill="#ffffff" fillOpacity="0.20" />
          <ellipse cx="32" cy="-2" rx="3" ry="1.8" transform="rotate(-25 32 -2)" fill={tint} fillOpacity="0.48" />
          <ellipse cx="-32" cy="8" rx="2.6" ry="1.6" transform="rotate(20 -32 8)" fill={tint} fillOpacity="0.42" />
          <ellipse cx="22" cy="14" rx="2.5" ry="1.5" transform="rotate(-15 22 14)" fill={tint} fillOpacity="0.38" />
        </g>
      );

    case "cypress-windmill":
      return (
        <g transform={`translate(${x}, ${y}) scale(${scale})`}>
          <ellipse cx="0" cy="34" rx="44" ry="7" fill="var(--foreground)" fillOpacity="0.08" />
          <ellipse cx="-26" cy="4" rx="8" ry="26" fill={tint} fillOpacity="0.32" />
          <ellipse cx="-14" cy="10" rx="6.5" ry="20" fill={tint} fillOpacity="0.24" />
          <g transform="translate(16, 4)">
            <polygon points="-8,30 -5,-12 5,-12 8,30" fill="var(--card)" fillOpacity="0.82" stroke="var(--border)" strokeWidth="1.5" />
            <path d="M -6 -12 Q 0 -22, 6 -12 Z" fill={tint} fillOpacity="0.44" />
            <g transform="translate(0, -10) rotate(22)">
              <rect x="-1.5" y="-22" width="3" height="44" rx="1" fill="var(--muted-foreground)" fillOpacity="0.52" />
              <rect x="-22" y="-1.5" width="44" height="3" rx="1" fill="var(--muted-foreground)" fillOpacity="0.52" />
            </g>
            <circle cx="0" cy="-10" r="3" fill="var(--primary)" fillOpacity="0.68" />
          </g>
        </g>
      );

    case "bamboo-mist":
      return (
        <g transform={`translate(${x}, ${y}) scale(${scale})`}>
          <ellipse cx="0" cy="34" rx="34" ry="6" fill="var(--foreground)" fillOpacity="0.07" />
          {[
            { bx: -14, h: 58, lean: -4 },
            { bx: 0, h: 68, lean: 2 },
            { bx: 14, h: 52, lean: 5 },
          ].map((stalk, idx) => (
            <g key={idx}>
              <line x1={stalk.bx} y1="32" x2={stalk.bx + stalk.lean} y2={32 - stalk.h} stroke={tint} strokeOpacity="0.40" strokeWidth="4.5" strokeLinecap="round" />
              <ellipse cx={stalk.bx + stalk.lean - 9} cy={32 - stalk.h + 12} rx="9" ry="3" transform={`rotate(-24 ${stalk.bx + stalk.lean - 9} ${32 - stalk.h + 12})`} fill={tint} fillOpacity="0.34" />
              <ellipse cx={stalk.bx + stalk.lean + 9} cy={32 - stalk.h + 22} rx="9" ry="3" transform={`rotate(22 ${stalk.bx + stalk.lean + 9} ${32 - stalk.h + 22})`} fill={tint} fillOpacity="0.30" />
            </g>
          ))}
        </g>
      );

    case "mesa-cactus":
      return (
        <g transform={`translate(${x}, ${y}) scale(${scale})`}>
          <ellipse cx="0" cy="34" rx="44" ry="7" fill="var(--foreground)" fillOpacity="0.08" />
          <path d="M -42 32 L -32 4 L -10 4 L -2 32 Z" fill={tint} fillOpacity="0.22" />
          <g transform="translate(18, 4)">
            <rect x="-4.5" y="-22" width="9" height="52" rx="4.5" fill="var(--primary)" fillOpacity="0.40" />
            <path d="M -4 4 L -13 4 Q -16 4, -16 -2 L -16 -10" fill="none" stroke="var(--primary)" strokeOpacity="0.40" strokeWidth="6" strokeLinecap="round" />
            <path d="M 4 -2 L 13 -2 Q 16 -2, 16 -8 L 16 -14" fill="none" stroke="var(--primary)" strokeOpacity="0.40" strokeWidth="6" strokeLinecap="round" />
          </g>
        </g>
      );

    case "lighthouse-cove":
      return (
        <g transform={`translate(${x}, ${y}) scale(${scale})`}>
          <ellipse cx="0" cy="34" rx="42" ry="7" fill="var(--foreground)" fillOpacity="0.08" />
          <g transform="translate(-12, 0)">
            <polygon points="-10,32 -6,-18 6,-18 10,32" fill="var(--card)" fillOpacity="0.82" stroke="var(--border)" strokeWidth="1.5" />
            <rect x="-7.5" y="-4" width="15" height="9" fill={tint} fillOpacity="0.42" />
            <rect x="-9" y="14" width="18" height="9" fill={tint} fillOpacity="0.42" />
            <rect x="-7" y="-24" width="14" height="6" rx="1" fill="var(--primary)" fillOpacity="0.62" />
            <polygon points="-7,-24 0,-32 7,-24" fill={tint} fillOpacity="0.62" />
            <polygon points="7,-22 44,-34 44,-10" fill="#fde047" fillOpacity="0.16" />
          </g>
          <g transform="translate(26, 22)">
            <polygon points="0,-16 0,0 11,0" fill="var(--card)" fillOpacity="0.80" stroke="var(--border)" strokeWidth="1" />
            <path d="M -6 2 L 12 2 L 8 7 L -2 7 Z" fill={tint} fillOpacity="0.42" />
          </g>
        </g>
      );
  }
}

/**
 * Seamless SVG scenery layer with ZERO hard horizontal band seams or clashing color stripes.
 * Uses smooth radial glows for celestial light and gentle feathered atmospheric washes so the
 * sky, flying birds, clouds, and layered flora melt naturally into the full-viewport gradient.
 */
export function PlanTrailScenery({
  world,
  width,
}: {
  world: TrailWorldTheme;
  width: number;
}) {
  const skySpanCount = Math.max(2, Math.ceil(width / 620));
  const cloudCount = Math.max(world.cloudDensity, Math.ceil(width / 290));
  const floraCount = Math.max(4, Math.ceil(width / 320));
  const birdFlocks = Math.max(2, Math.ceil(width / 520));
  const glowId = `celestial-glow-${world.id}`;
  const mistId = `ground-mist-${world.id}`;

  return (
    <g>
      <defs>
        {/* Smooth zero-edge radial glow behind sun / moon / comet */}
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={world.sunColor} stopOpacity="0.34" />
          <stop offset="48%" stopColor={world.sunColor} stopOpacity="0.12" />
          <stop offset="100%" stopColor={world.sunColor} stopOpacity="0" />
        </radialGradient>

        {/* Soft, feathered radial valley glow — blends smoothly into the unified background with no sharp edges */}
        <radialGradient id={mistId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.11" />
          <stop offset="55%" stopColor="var(--primary)" stopOpacity="0.04" />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Soft ambient feathered horizon blooms behind the lower trail (zero hard edge lines) */}
      {Array.from({ length: Math.max(2, Math.ceil(width / 560)) }, (_, i) => (
        <ellipse
          key={`bloom-${i}`}
          cx={240 + i * 560}
          cy={500 + (i % 2) * 32}
          rx={340}
          ry={140}
          fill={`url(#${mistId})`}
        />
      ))}

      {/* Celestial centerpiece(s) in the sky */}
      {Array.from({ length: skySpanCount }, (_, i) => {
        const cx = i === 0 ? Math.min(280, width * 0.24) : 280 + i * 680;
        if (cx > width - 100) return null;
        return (
          <g key={`cel-${i}`}>
            {renderCelestial(world.celestial, cx, 78 + (i % 2) * 18, world.sunColor, glowId)}
          </g>
        );
      })}

      {/* Sculpted sky clouds */}
      {Array.from({ length: cloudCount }, (_, i) => {
        const cx = 140 + i * 285 + ((i * 53) % 70);
        if (cx > width - 70) return null;
        const cy = 54 + ((i * 37) % 66);
        const sc = 0.72 + (i % 3) * 0.16;
        return <g key={`cloud-${i}`}>{renderCloud(cx, cy, sc)}</g>;
      })}

      {/* Flying birds gliding across the sky */}
      {Array.from({ length: birdFlocks }, (_, fIdx) => {
        const baseX = 410 + fIdx * 520;
        const baseY = 76 + (fIdx % 2) * 32;
        return (
          <g key={`flock-${fIdx}`}>
            {Array.from({ length: Math.min(4, world.birdCount) }, (_, bIdx) => {
              const bx = baseX + bIdx * 28 + (bIdx % 2) * 8;
              const by = baseY + (bIdx % 2 === 0 ? -bIdx * 4 : bIdx * 7);
              if (bx > width - 40) return null;
              return (
                <g key={bIdx}>
                  {renderBird(world.birds, bx, by, 0.78 + (bIdx % 2) * 0.2)}
                </g>
              );
            })}
          </g>
        );
      })}

      {/* Richly illustrated trees & landmarks along the lower trail */}
      {Array.from({ length: floraCount }, (_, i) => {
        const fx = 92 + i * 316 + ((i * 41) % 60);
        if (fx > width - 60) return null;
        const fy = i % 2 === 0 ? 562 : 542;
        const sc = 0.86 + (i % 3) * 0.14;
        return (
          <g key={`flora-${i}`}>
            {renderFloraGroup(world.flora, fx, fy, sc, world.foliageTint)}
          </g>
        );
      })}
    </g>
  );
}
