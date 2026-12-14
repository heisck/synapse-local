'use client';

/**
 * The Synapse mascot: an articulated SVG rig (head, arms, legs) that breathes when idle, tilts its head and raises
 * a hand when thinking, and moves its mouth while speaking. `headOnly` crops it to the head for small avatars.
 * Its animations live in one static stylesheet shared by every mascot on the page.
 */

import React from 'react';
import './synapse-mascot.css';

type MascotPose = 'idle' | 'think';

interface SynapseMascotProps {
  pose?: MascotPose;
  /** Rendered width in px (height scales with the viewBox). Default: 140 */
  size?: number;
  /** Crop the rig to the animated head, for compact avatar treatments. */
  headOnly?: boolean;
  /** Speech playback, independent of the standing/thinking pose. */
  speaking?: boolean;
  className?: string;
  /** Holds the animation still, for a mascot covered by an opaque screen. */
  paused?: boolean;
  /** Overrides the default aria label. Pass "" to hide it from assistive tech. */
  label?: string;
}

const PALETTE = {
  torsoMain: '#4c6185',
  torsoHem: '#3b4b6b',
  torsoStripe: '#2d3b54',
  pants: '#2d3b54',
  cuff: '#1e283b',
  shoeUpper: '#4c6185',
  shoeSole: '#eaedf2',
  shoeLace: '#eaedf2',
  glove: '#eaedf2',
  armSleeve: '#4c6185',
  armCuff: '#3b4b6b',
  headBorder: '#2b3e73',
  headFill: '#d5dce6',
  headCrease: '#a3b5c9',
  blush: '#a3b5c9',
  eyePupil: '#1a1f2c',
  eyeHighlight: '#ffffff',
  eyebrow: '#2b3e73',
  nose: '#94a6bb',
  mouth: '#2b3e73',
  mouthOpen: '#831843',
  teeth: '#ffffff',
  shadow: '#000000',
};

/**
 * `useReducedMotion`, but only once the client is allowed to disagree with the server.
 *
 * The server has no media query, so it renders as though motion were fine. Answering from the media query on the
 * first client render made the two trees disagree on `data-reduced-motion` at hydration, on every page load.
 * Holding the answer until after hydration makes the first client render match the server's; the stylesheet's
 * `prefers-reduced-motion` rule already stops the animations before then.
 */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void): () => void {
  const media = typeof window !== 'undefined' ? window.matchMedia?.(REDUCED_MOTION_QUERY) : undefined;
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
}

function readReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.(REDUCED_MOTION_QUERY)?.matches);
}

function useReducedMotionAfterHydration(): boolean {
  return React.useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}

export const SynapseMascot = React.memo(function SynapseMascot({
  pose = 'idle',
  size = 140,
  headOnly = false,
  speaking = false,
  className = '',
  paused = false,
  label,
}: SynapseMascotProps) {
  const reduceMotion = useReducedMotionAfterHydration();
  const thinking = pose === 'think';

  // The compact crop keeps the idea bulb and the full head outline, and leaves the body out.
  const viewBox = headOnly ? '95 -25 410 350' : '-45 -120 690 740';
  const height = Math.round((size * (headOnly ? 350 : 740)) / (headOnly ? 410 : 690));
  const ariaLabel = label === '' ? undefined : label ?? `Synapse the mascot, ${thinking ? 'thinking' : 'standing'}`;
  // Eyes glance up and right while thinking.
  const eyeDx = thinking ? 4 : 0;
  const eyeDy = thinking ? -4 : 0;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      width={size}
      height={height}
      className={`synapse-mascot-rig ${className}`}
      data-pose={pose}
      data-head-only={headOnly || undefined}
      data-speaking={speaking || undefined}
      data-reduced-motion={reduceMotion || undefined}
      data-paused={paused || undefined}
      role={label === '' ? 'presentation' : 'img'}
      aria-label={ariaLabel}
      style={{ overflow: headOnly ? 'hidden' : 'visible', shapeRendering: 'geometricPrecision' }}
    >
      {/* ── GROUND SHADOW ── */}
      <g className="joint-shadow">
        <ellipse cx="300" cy="575" rx="140" ry="12" fill={PALETTE.shadow} opacity="0.08" />
      </g>

      <g className="joint-char">
        {/* ── LEFT LEG & SNEAKER ── */}
        <g>
          <polygon points="250,400 285,400 255,535 225,535" fill={PALETTE.pants} />
          <rect x="222" y="520" width="36" height="15" rx="4" fill={PALETTE.cuff} />
          <path d="M 215,565 C 215,540 270,540 270,565 Z" fill={PALETTE.shoeUpper} />
          <rect x="210" y="565" width="65" height="12" rx="5" fill={PALETTE.shoeSole} />
          <line x1="230" y1="547" x2="255" y2="547" stroke={PALETTE.shoeLace} strokeWidth="3" strokeLinecap="round" />
          <line x1="228" y1="555" x2="257" y2="555" stroke={PALETTE.shoeLace} strokeWidth="3" strokeLinecap="round" />
        </g>

        {/* ── RIGHT LEG & SNEAKER ── */}
        <g>
          <polygon points="315,400 350,400 375,535 345,535" fill={PALETTE.pants} />
          <rect x="342" y="520" width="36" height="15" rx="4" fill={PALETTE.cuff} />
          <path d="M 330,565 C 330,540 385,540 385,565 Z" fill={PALETTE.shoeUpper} />
          <rect x="325" y="565" width="65" height="12" rx="5" fill={PALETTE.shoeSole} />
          <line x1="345" y1="547" x2="370" y2="547" stroke={PALETTE.shoeLace} strokeWidth="3" strokeLinecap="round" />
          <line x1="343" y1="555" x2="372" y2="555" stroke={PALETTE.shoeLace} strokeWidth="3" strokeLinecap="round" />
        </g>

        {/* ── TORSO / SWEATER ── */}
        <g>
          <rect x="220" y="270" width="160" height="155" rx="30" fill={PALETTE.torsoMain} />
          <rect x="220" y="410" width="160" height="20" rx="10" fill={PALETTE.torsoHem} />
          <path d="M 275,290 L 275,340" fill="none" stroke={PALETTE.torsoStripe} strokeWidth="4" strokeLinecap="round" />
          <path d="M 325,290 L 325,340" fill="none" stroke={PALETTE.torsoStripe} strokeWidth="4" strokeLinecap="round" />
        </g>

        {/* ── LEFT ARM & GLOVE ── */}
        <g className="joint-arm-l">
          <rect x="90" y="295" width="160" height="45" rx="20" fill={PALETTE.armSleeve} />
          <ellipse cx="75" cy="317" rx="22" ry="16" fill={PALETTE.glove} />
          <ellipse cx="85" cy="305" rx="10" ry="7" fill={PALETTE.glove} transform="rotate(-30 85 305)" />
          <rect x="90" y="292" width="15" height="51" rx="4" fill={PALETTE.armCuff} />
        </g>

        {/* ── RIGHT ARM & GLOVE ── */}
        <g className="joint-arm-r">
          <rect x="350" y="295" width="160" height="45" rx="20" fill={PALETTE.armSleeve} />
          <ellipse cx="525" cy="317" rx="22" ry="16" fill={PALETTE.glove} />
          <ellipse cx="515" cy="305" rx="10" ry="7" fill={PALETTE.glove} transform="rotate(30 515 305)" />
          <rect x="495" y="292" width="15" height="51" rx="4" fill={PALETTE.armCuff} />
        </g>

        {/* ── HEAD & BRAIN LOBES (HINGED AT NECK) ── */}
        <g className="joint-head">
          {/* Neck Collar */}
          <path d="M 230,275 Q 300,320 370,275 L 370,305 Q 300,350 230,305 Z" fill={PALETTE.pants} opacity="0.8" />

          {/* Outer Darker Lobes */}
          <g fill={PALETTE.headBorder} data-silhouette>
            <circle cx="260" cy="80" r="67" />
            <circle cx="340" cy="80" r="67" />
            <circle cx="180" cy="120" r="67" />
            <circle cx="420" cy="120" r="67" />
            <circle cx="170" cy="190" r="62" />
            <circle cx="430" cy="190" r="62" />
            <circle cx="210" cy="245" r="62" />
            <circle cx="390" cy="245" r="62" />
            <circle cx="300" cy="260" r="57" />
            <circle cx="300" cy="160" r="102" />
          </g>

          {/* Inner Light Lobes */}
          <g fill={PALETTE.headFill}>
            <circle cx="260" cy="80" r="55" />
            <circle cx="340" cy="80" r="55" />
            <circle cx="180" cy="120" r="55" />
            <circle cx="420" cy="120" r="55" />
            <circle cx="170" cy="190" r="50" />
            <circle cx="430" cy="190" r="50" />
            <circle cx="210" cy="245" r="50" />
            <circle cx="390" cy="245" r="50" />
            <circle cx="300" cy="260" r="45" />
            <circle cx="300" cy="160" r="90" />
          </g>

          {/* Inner Brain Creases / Folds */}
          <g fill="none" stroke={PALETTE.headCrease} strokeLinecap="round">
            <path d="M 300,85 Q 295,115 300,135" strokeWidth="5" opacity="0.6" />
            <path d="M 230,120 A 30,30 0 0,1 255,95" strokeWidth="4" opacity="0.5" />
            <path d="M 370,120 A 30,30 0 0,0 345,95" strokeWidth="4" opacity="0.5" />
            <path d="M 195,170 A 30,30 0 0,1 215,205" strokeWidth="4" opacity="0.5" />
            <path d="M 405,170 A 30,30 0 0,0 385,205" strokeWidth="4" opacity="0.5" />
          </g>

          {/* ── IDEA LIGHTBULB WHILE THINKING ── */}
          {thinking && (
            <g transform="translate(300, 10) scale(0.75)" className="animate-pulse">
              <circle cx="0" cy="0" r="18" fill="#fef08a" stroke="#ca8a04" strokeWidth="3" />
              <path d="M -8,15 L 8,15 L 5,24 L -5,24 Z" fill="#94a3b8" />
              <line x1="0" y1="-26" x2="0" y2="-34" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
              <line x1="20" y1="-20" x2="26" y2="-26" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
              <line x1="-20" y1="-20" x2="-26" y2="-26" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
            </g>
          )}

          {/* ── FACE: CHEEKS, EYES, EYEBROWS, NOSE, MOUTH ── */}
          <g className="joint-face">
            <ellipse cx="235" cy="205" rx="16" ry="10" fill={PALETTE.blush} opacity={0.6} />
            <ellipse cx="365" cy="205" rx="16" ry="10" fill={PALETTE.blush} opacity={0.6} />

            {/* The offset sits on an outer group: the blink animates the inner group's transform. */}
            <g transform={`translate(${eyeDx}, ${eyeDy})`}>
              <g className="anim-mascot-lid">
                <ellipse cx="260" cy="180" rx="15" ry="15" fill={PALETTE.eyePupil} data-eye="L" />
                <circle cx="265" cy="174" r="5" fill={PALETTE.eyeHighlight} />
                <circle cx="256" cy="184" r="2.5" fill={PALETTE.eyeHighlight} />
                <ellipse cx="340" cy="180" rx="15" ry="15" fill={PALETTE.eyePupil} data-eye="R" />
                <circle cx="345" cy="174" r="5" fill={PALETTE.eyeHighlight} />
                <circle cx="336" cy="184" r="2.5" fill={PALETTE.eyeHighlight} />
              </g>
            </g>

            {thinking ? (
              /* One eyebrow raised high */
              <g fill="none" stroke={PALETTE.eyebrow} strokeWidth="4.5" strokeLinecap="round">
                <path d="M 240,132 Q 255,118 272,126" />
                <path d="M 330,146 Q 345,142 355,149" />
              </g>
            ) : (
              <g fill="none" stroke={PALETTE.eyebrow} strokeWidth="4" strokeLinecap="round">
                <path d="M 245,145 Q 255,135 270,140" />
                <path d="M 330,140 Q 345,135 355,145" />
              </g>
            )}

            <path d="M 297,192 Q 300,197 303,192" fill="none" stroke={PALETTE.nose} strokeWidth="3" strokeLinecap="round" />

            {speaking ? (
              <g className="mascot-speaking-mouth">
                <ellipse cx="300" cy="218" rx="15" ry="9" fill={PALETTE.mouthOpen} stroke={PALETTE.mouth} strokeWidth="3" />
                <path d="M 289,215 Q 300,218 311,215" fill="none" stroke={PALETTE.teeth} strokeWidth="3" strokeLinecap="round" />
              </g>
            ) : thinking ? (
              /* Contemplative smirk */
              <path d="M 286,216 Q 302,210 318,220" fill="none" stroke={PALETTE.mouth} strokeWidth="4" strokeLinecap="round" />
            ) : (
              <path d="M 283,212 Q 300,225 317,212" fill="none" stroke={PALETTE.mouth} strokeWidth="4" strokeLinecap="round" />
            )}
          </g>
        </g>
      </g>
    </svg>
  );
});
