'use client';

/**
 * Synapse Mascot — The Master Articulated Mascot Rig.
 *
 * True to the authentic landing page character geometry and kinematics:
 * - Exact landing page arm sleeves (rect x=90/350), cuffs (rect w=15), and mitten gloves (ellipse rx=22, ry=16) with thumbs (ellipse rx=10, ry=7)
 * - Shoulder hinges at (230, 317) and (370, 317) with canonical angular rotations
 * - Realistic hat removal & scholar bow choreography
 * - Duolingo-style aerodynamic screen flight
 * - 24 life-like character actions with GPU-composited 60–120 FPS performance
 */

import React, { useId, useMemo } from 'react';

export const MASCOT_POSES = [
  'idle',
  'wave',
  'celebrate',
  'cheer',
  'jump',
  'think',
  'raise-eyebrows',
  'bow',
  'tip-hat',
  'flying',
  'study',
  'juggle',
  'magic',
  'flex',
  'guitar',
  'sleep',
  'hug',
  'laugh',
  'nod-yes',
  'shake-no',
  'dance',
  'highfive',
  'clap',
  'walk',
] as const;

export type MascotPose = (typeof MASCOT_POSES)[number];

export type MascotAccessoryType =
  | 'none'
  | 'sunglasses'
  | 'crown'
  | 'party-hat'
  | 'grad-cap'
  | 'hat'
  | 'gold-medal'
  | 'trophy'
  | 'fire'
  | 'lightning'
  | 'cape'
  | 'guitar'
  | 'book'
  | 'wand';

export interface SynapseMascotProps {
  pose?: MascotPose;
  /** Rendered width in px (height scales proportionally with viewBox 690x740). Default: 140 */
  size?: number;
  /** Crop the shared rig to the animated head, for compact avatar treatments. */
  headOnly?: boolean;
  /** Speech playback, independent of the mascot's standing/thinking pose. */
  speaking?: boolean;
  className?: string;
  /** Overrides default aria label. Pass "" to hide from a11y. */
  label?: string;
  /** Optional accessory attached to mascot. */
  accessory?: MascotAccessoryType;
  /** Animation speed multiplier (1 = normal, 0.5 = slow-mo, 1.5 = turbo). Default: 1 */
  speed?: number;
  /** Enable dynamic screen-wide flight traversal (swooping across the screen). */
  flightMode?: boolean;
}

/** The skeleton anchors in canonical viewBox units (690x740). */
export const MASCOT_RIG = {
  view: { w: 690, h: 740, x: -45, y: -120 },
  neck: { x: 300, y: 275 },
  shoulderL: { x: 230, y: 317 },
  shoulderR: { x: 370, y: 317 },
  hipL: { x: 267, y: 400 },
  hipR: { x: 332, y: 400 },
  ground: { x: 300, y: 575 },
  headCenter: { x: 300, y: 160 },
};

/* ────────────────────────── Colors & Palette ────────────────────────── */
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
  blushWarm: '#f43f5e',
  eyePupil: '#1a1f2c',
  eyeHighlight: '#ffffff',
  eyebrow: '#2b3e73',
  nose: '#94a6bb',
  mouth: '#2b3e73',
  mouthOpen: '#831843',
  tongue: '#f43f5e',
  teeth: '#ffffff',
  shadow: '#000000',
};

/* ────────────────────────── SynapseMascot ────────────────────────── */
/**
 * `useReducedMotion`, but only once the client is allowed to disagree with the
 * server.
 *
 * The hook answers from the media query on the very first client render. The
 * server has no media query, so it renders as though motion were fine, and on
 * a machine that prefers reduced motion the two trees disagree on
 * `data-reduced-motion` the moment React hydrates. React reported it as
 * "a tree hydrated but some attributes of the server rendered HTML didn't
 * match ... This won't be patched up", on every page load, because the mascot
 * is inside the auth loading screen that every visit starts on.
 *
 * Holding the answer until after hydration makes the first client render
 * identical to the server's by construction. The cost is one frame of motion
 * for someone who asked for none; the CSS rule that reads this attribute then
 * takes over, and the animations it disables are all long enough to be caught
 * mid-flight rather than played out.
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
  label,
  accessory = 'none',
  speed = 1,
  flightMode = false,
}: SynapseMascotProps) {
  const reduceMotion = useReducedMotionAfterHydration();
  const idPrefix = useId().replace(/[:]/g, '');

  // Normalize aliases
  const canonicalPose = useMemo<MascotPose>(() => {
    if (pose === 'cheer') return 'celebrate';
    if (pose === 'raise-eyebrows') return 'think';
    if (pose === 'tip-hat') return 'bow';
    if (pose === 'clap') return 'highfive';
    return pose;
  }, [pose]);

  // Duration calculations
  const duration = (baseSec: number) => `${Math.max(0.2, baseSec / (speed || 1))}s`;

  // The compact crop includes the idea bulb and the full outline while keeping
  // the body out of small avatar treatments.
  const viewBox = headOnly ? '95 -25 410 350' : '-45 -120 690 740';
  const height = Math.round((size * (headOnly ? 350 : 740)) / (headOnly ? 410 : 690));

  const ariaLabel =
    label === ''
      ? undefined
      : label ?? `Synapse the mascot, ${canonicalPose === 'idle' ? 'standing' : canonicalPose}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      width={size}
      height={height}
      className={`synapse-mascot-rig ${flightMode || canonicalPose === 'flying' ? 'synapse-mascot-flying-active' : ''} ${className}`}
      data-pose={canonicalPose}
      data-accessory={accessory}
      data-head-only={headOnly || undefined}
      data-speaking={speaking || undefined}
      data-reduced-motion={reduceMotion || undefined}
      role={label === '' ? 'presentation' : 'img'}
      aria-label={ariaLabel}
      style={{ overflow: headOnly ? 'hidden' : 'visible', shapeRendering: 'geometricPrecision' }}
    >
      <defs>
        {/* Glow Filters */}
        <filter id={`${idPrefix}-glow-fire`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="12" result="blur" />
          <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>
        <filter id={`${idPrefix}-glow-magic`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="8" result="blur" />
          <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>
        <filter id={`${idPrefix}-glow-lightning`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="8" result="blur" />
          <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>

        {/* Gradients */}
        <linearGradient id={`${idPrefix}-fire-grad`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#f97316" stopOpacity="0.8" />
          <stop offset="50%" stopColor="#eab308" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#fef08a" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-crown-gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-cape-grad`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="50%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#8b5cf6" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-book-grad`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="50%" stopColor="#f1f5f9" />
          <stop offset="100%" stopColor="#e2e8f0" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-orb-1`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-orb-2`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f43f5e" />
          <stop offset="100%" stopColor="#be123c" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-orb-3`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#facc15" />
          <stop offset="100%" stopColor="#ca8a04" />
        </linearGradient>
      </defs>

      <style>{`
        @keyframes mascotTalk { 0% { transform: scaleY(.35) scaleX(1.06); } 35% { transform: scaleY(.9) scaleX(.9); } 70% { transform: scaleY(.5) scaleX(1.1); } 100% { transform: scaleY(1.1) scaleX(.95); } }
        /* ══════════════════════ CORE JOINT RIG TRANSFORM-ORIGINS ══════════════════════ */
        .synapse-mascot-rig .joint-char    { transform-origin: 300px 575px; }
        .synapse-mascot-rig .joint-head    { transform-origin: 300px 275px; }
        .synapse-mascot-rig .joint-face    { transform-origin: 300px 180px; }
        .synapse-mascot-rig .joint-arm-l   { transform-origin: 230px 317px; transform: rotate(-75deg); }
        .synapse-mascot-rig .joint-arm-r   { transform-origin: 370px 317px; transform: rotate(75deg); }
        .synapse-mascot-rig .joint-leg-l   { transform-origin: 267px 400px; }
        .synapse-mascot-rig .joint-leg-r   { transform-origin: 332px 400px; }
        .synapse-mascot-rig .joint-shadow  { transform-origin: 300px 575px; }
        .synapse-mascot-rig .joint-hat     { transform-origin: 300px 80px; }
        .synapse-mascot-rig .joint-cape    { transform-origin: 220px 290px; }

        .synapse-mascot-rig[data-reduced-motion="true"] * {
          animation: none !important;
        }

        /* Compact avatar crop: keep the canonical head and its pose animation,
           while removing every other articulated body part from the SVG. */
        .synapse-mascot-rig[data-head-only="true"] > .joint-shadow,
        .synapse-mascot-rig[data-head-only="true"] > .joint-char > :not(.joint-head) {
          display: none;
        }
        .synapse-mascot-rig[data-head-only="true"] > .joint-char {
          animation: none !important;
        }

        /* ══════════════════════ 1. IDLE (NATURAL BREATHING & BLINK) ══════════════════════ */
        .synapse-mascot-rig[data-pose="idle"] .joint-char   { animation: animIdleChar ${duration(3.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="idle"] .joint-head   { animation: animIdleHead ${duration(3.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="idle"] .joint-arm-l  { animation: animIdleArmL ${duration(3.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="idle"] .joint-arm-r  { animation: animIdleArmR ${duration(3.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="idle"] .joint-shadow { animation: animIdleShadow ${duration(3.2)} infinite ease-in-out; }

        @keyframes animIdleChar {
          0%, 100% { transform: translateY(0px) scaleY(1); }
          50%      { transform: translateY(-7px) scaleY(1.015); }
        }
        @keyframes animIdleHead {
          0%, 100% { transform: rotate(0deg); }
          30%      { transform: rotate(2deg); }
          70%      { transform: rotate(-2deg); }
        }
        @keyframes animIdleArmL {
          0%, 100% { transform: rotate(-75deg); }
          50%      { transform: rotate(-70deg); }
        }
        @keyframes animIdleArmR {
          0%, 100% { transform: rotate(75deg); }
          50%      { transform: rotate(70deg); }
        }
        @keyframes animIdleShadow {
          0%, 100% { transform: scale(1); opacity: 0.08; }
          50%      { transform: scale(0.94); opacity: 0.06; }
        }

        /* ══════════════════════ 2. CELEBRATE / CHEER / JUMP (CORRECT ANSWER VICTORY LEAP!) ══════════════════════ */
        .synapse-mascot-rig[data-pose="celebrate"] .joint-char,
        .synapse-mascot-rig[data-pose="jump"] .joint-char       { animation: animCelebrateChar ${duration(1.3)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="celebrate"] .joint-head,
        .synapse-mascot-rig[data-pose="jump"] .joint-head       { animation: animCelebrateHead ${duration(1.3)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="celebrate"] .joint-arm-l,
        .synapse-mascot-rig[data-pose="jump"] .joint-arm-l      { animation: animCelebrateArmL ${duration(1.3)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="celebrate"] .joint-arm-r,
        .synapse-mascot-rig[data-pose="jump"] .joint-arm-r      { animation: animCelebrateArmR ${duration(1.3)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="celebrate"] .joint-leg-l,
        .synapse-mascot-rig[data-pose="jump"] .joint-leg-l      { animation: animCelebrateLegL ${duration(1.3)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="celebrate"] .joint-leg-r,
        .synapse-mascot-rig[data-pose="jump"] .joint-leg-r      { animation: animCelebrateLegR ${duration(1.3)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="celebrate"] .joint-shadow,
        .synapse-mascot-rig[data-pose="jump"] .joint-shadow     { animation: animCelebrateShadow ${duration(1.3)} infinite ease-in-out; }

        @keyframes animCelebrateChar {
          0%, 100% { transform: translateY(0) scale(1); }
          16%      { transform: translateY(12px) scale(1.06, 0.92); }
          46%      { transform: translateY(-56px) scale(0.96, 1.08); }
          74%      { transform: translateY(10px) scale(1.05, 0.92); }
          86%      { transform: translateY(-5px) scale(0.99, 1.01); }
        }
        @keyframes animCelebrateHead {
          0%, 100% { transform: rotate(0deg) translateY(0); }
          16%      { transform: rotate(-2deg) translateY(3px); }
          46%      { transform: rotate(3deg) translateY(-5px); }
          74%      { transform: rotate(-2deg) translateY(4px); }
        }
        @keyframes animCelebrateArmL {
          0%, 100% { transform: rotate(-75deg); }
          16%      { transform: rotate(-100deg); }
          46%      { transform: rotate(135deg); }
          60%      { transform: rotate(120deg); }
          74%      { transform: rotate(130deg); }
        }
        @keyframes animCelebrateArmR {
          0%, 100% { transform: rotate(75deg); }
          16%      { transform: rotate(100deg); }
          46%      { transform: rotate(-135deg); }
          60%      { transform: rotate(-120deg); }
          74%      { transform: rotate(-130deg); }
        }
        @keyframes animCelebrateLegL {
          0%, 100% { transform: rotate(0deg) scaleY(1); }
          16%      { transform: rotate(6deg) scaleY(0.9); }
          46%      { transform: rotate(-10deg) scaleY(1.04); }
          74%      { transform: rotate(8deg) scaleY(0.88); }
        }
        @keyframes animCelebrateLegR {
          0%, 100% { transform: rotate(0deg) scaleY(1); }
          16%      { transform: rotate(-6deg) scaleY(0.9); }
          46%      { transform: rotate(10deg) scaleY(1.04); }
          74%      { transform: rotate(-8deg) scaleY(0.88); }
        }
        @keyframes animCelebrateShadow {
          0%, 100% { transform: scale(1); opacity: 0.08; }
          16%      { transform: scale(1.15); opacity: 0.11; }
          46%      { transform: scale(0.65); opacity: 0.03; }
          74%      { transform: scale(1.18); opacity: 0.12; }
          86%      { transform: scale(0.96); opacity: 0.07; }
        }

        /* ══════════════════════ 3. WAVE / GREET (ORGANIC WAVING GLOVE) ══════════════════════ */
        .synapse-mascot-rig[data-pose="wave"] .joint-char   { animation: animWaveChar ${duration(2.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="wave"] .joint-head   { animation: animWaveHead ${duration(2.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="wave"] .joint-arm-l  { animation: animWaveArmL ${duration(2.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="wave"] .joint-arm-r  { animation: animWaveArmR ${duration(2.4)} infinite ease-in-out; }

        @keyframes animWaveChar {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-6px); }
        }
        @keyframes animWaveHead {
          0%, 100% { transform: rotate(-3deg); }
          50%      { transform: rotate(3deg); }
        }
        @keyframes animWaveArmL {
          0%, 100% { transform: rotate(-75deg); }
          50%      { transform: rotate(-70deg); }
        }
        @keyframes animWaveArmR {
          0%, 100% { transform: rotate(75deg); }
          15%      { transform: rotate(-60deg); }
          28%      { transform: rotate(-105deg); }
          42%      { transform: rotate(-60deg); }
          56%      { transform: rotate(-105deg); }
          70%      { transform: rotate(-60deg); }
          86%      { transform: rotate(75deg); }
        }

        /* ══════════════════════ 4. THINK / RAISE-EYEBROWS / EUREKA ══════════════════════ */
        .synapse-mascot-rig[data-pose="think"] .joint-char  { animation: animThinkChar ${duration(2.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="think"] .joint-head  { animation: animThinkHead ${duration(2.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="think"] .joint-arm-l { animation: animThinkArmL ${duration(2.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="think"] .joint-arm-r { animation: animThinkArmR ${duration(2.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="think"] .joint-face  { animation: animThinkFace ${duration(2.8)} infinite ease-in-out; }

        @keyframes animThinkChar {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          50%      { transform: translateY(-4px) rotate(1.5deg); }
        }
        @keyframes animThinkHead {
          0%, 100% { transform: rotate(6deg); }
          50%      { transform: rotate(9deg); }
        }
        @keyframes animThinkArmL {
          0%, 100% { transform: rotate(-75deg); }
          50%      { transform: rotate(-80deg); }
        }
        @keyframes animThinkArmR {
          0%, 100% { transform: rotate(-125deg); }
          50%      { transform: rotate(-130deg); }
        }
        @keyframes animThinkFace {
          0%, 100% { transform: translate(5px, -3px); }
          50%      { transform: translate(7px, -5px); }
        }

        /* ══════════════════════ 5. BOW / TIP-HAT / REMOVE-HAT (REAL HAND-HAT LIFT) ══════════════════════ */
        .synapse-mascot-rig[data-pose="bow"] .joint-char  { animation: animBowChar ${duration(3.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="bow"] .joint-head  { animation: animBowHead ${duration(3.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="bow"] .joint-arm-l { animation: animBowArmL ${duration(3.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="bow"] .joint-arm-r { animation: animBowArmR ${duration(3.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="bow"] .joint-hat   { animation: animBowHat ${duration(3.6)} infinite ease-in-out; }

        @keyframes animBowChar {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          30%, 65% { transform: translateY(6px) rotate(8deg); }
          85%      { transform: translateY(-1px) rotate(-1deg); }
        }
        @keyframes animBowHead {
          0%, 100% { transform: rotate(0deg) translateY(0); }
          30%, 65% { transform: rotate(10deg) translateY(4px); }
          85%      { transform: rotate(-1deg); }
        }
        @keyframes animBowArmL {
          0%, 100% { transform: rotate(-75deg); }
          30%, 65% { transform: rotate(-35deg); }
        }
        @keyframes animBowArmR {
          0%, 100% { transform: rotate(75deg); }
          20%      { transform: rotate(-135deg); }
          40%, 60% { transform: rotate(-70deg) translateY(-10px); }
          80%      { transform: rotate(-130deg); }
          92%      { transform: rotate(75deg); }
        }
        @keyframes animBowHat {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          20%      { transform: translateY(-10px) rotate(-3deg); }
          40%, 60% { transform: translateY(-38px) rotate(-16deg) translateX(15px); }
          80%      { transform: translateY(-8px) rotate(-2deg); }
          90%      { transform: translateY(0) rotate(0deg); }
        }

        /* ══════════════════════ 6. FLYING / SUPERHERO (DUOLINGO FLIGHT) ══════════════════════ */
        .synapse-mascot-rig[data-pose="flying"] .joint-char  { animation: animFlyChar ${duration(2.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flying"] .joint-head  { animation: animFlyHead ${duration(2.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flying"] .joint-arm-l { animation: animFlyArmL ${duration(2.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flying"] .joint-arm-r { animation: animFlyArmR ${duration(2.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flying"] .joint-leg-l { animation: animFlyLeg ${duration(2.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flying"] .joint-leg-r { animation: animFlyLeg ${duration(2.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flying"] .joint-cape  { animation: animFlyCape ${duration(0.7)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flying"] .joint-shadow{ animation: animFlyShadow ${duration(2.2)} infinite ease-in-out; }

        @keyframes animFlyChar {
          0%, 100% { transform: translateY(-15px) rotate(14deg) scale(0.92); }
          50%      { transform: translateY(-30px) rotate(18deg) scale(0.92); }
        }
        @keyframes animFlyHead {
          0%, 100% { transform: rotate(-8deg); }
          50%      { transform: rotate(-12deg); }
        }
        @keyframes animFlyArmL {
          0%, 100% { transform: rotate(-25deg); }
          50%      { transform: rotate(-35deg); }
        }
        @keyframes animFlyArmR {
          0%, 100% { transform: rotate(-155deg); }
          50%      { transform: rotate(-162deg); }
        }
        @keyframes animFlyLeg {
          0%, 100% { transform: rotate(-18deg); }
          50%      { transform: rotate(-24deg); }
        }
        @keyframes animFlyCape {
          0%, 100% { transform: rotate(-4deg) skewY(-3deg); }
          50%      { transform: rotate(6deg) skewY(4deg); }
        }
        @keyframes animFlyShadow {
          0%, 100% { transform: scale(0.75, 0.55) translateX(20px); opacity: 0.05; }
          50%      { transform: scale(0.65, 0.45) translateX(30px); opacity: 0.03; }
        }

        /* ══════════════════════ 7. STUDY / READ BOOK ══════════════════════ */
        .synapse-mascot-rig[data-pose="study"] .joint-char  { animation: animStudyChar ${duration(2.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="study"] .joint-head  { animation: animStudyHead ${duration(2.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="study"] .joint-arm-l { animation: animStudyArmL ${duration(2.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="study"] .joint-arm-r { animation: animStudyArmR ${duration(2.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="study"] .anim-study-scan { animation: animStudyScan ${duration(1.8)} infinite ease-in-out; }

        @keyframes animStudyChar {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-4px); }
        }
        @keyframes animStudyHead {
          0%, 100% { transform: rotate(6deg) translateY(4px); }
          50%      { transform: rotate(10deg) translateY(6px); }
        }
        @keyframes animStudyArmL {
          0%, 100% { transform: rotate(-35deg); }
          50%      { transform: rotate(-38deg); }
        }
        @keyframes animStudyArmR {
          0%, 100% { transform: rotate(35deg); }
          50%      { transform: rotate(38deg); }
        }
        @keyframes animStudyScan {
          0%, 100% { transform: translateX(-4px); }
          50%      { transform: translateX(6px); }
        }

        /* ══════════════════════ 8. JUGGLE (CASCADE ORBS) ══════════════════════ */
        .synapse-mascot-rig[data-pose="juggle"] .joint-char  { animation: animJuggleChar ${duration(1.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="juggle"] .joint-arm-l { animation: animJuggleArmL ${duration(0.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="juggle"] .joint-arm-r { animation: animJuggleArmR ${duration(0.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="juggle"] .anim-juggle-1 { animation: animJuggleOrb1 ${duration(1.2)} infinite linear; }
        .synapse-mascot-rig[data-pose="juggle"] .anim-juggle-2 { animation: animJuggleOrb2 ${duration(1.2)} infinite linear; }
        .synapse-mascot-rig[data-pose="juggle"] .anim-juggle-3 { animation: animJuggleOrb3 ${duration(1.2)} infinite linear; }

        @keyframes animJuggleChar {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-5px); }
        }
        @keyframes animJuggleArmL {
          0%, 100% { transform: rotate(-45deg); }
          50%      { transform: rotate(-65deg); }
        }
        @keyframes animJuggleArmR {
          0%, 100% { transform: rotate(65deg); }
          50%      { transform: rotate(45deg); }
        }
        @keyframes animJuggleOrb1 {
          0%   { transform: translate(220px, 320px); opacity: 1; }
          25%  { transform: translate(260px, 140px); }
          50%  { transform: translate(380px, 320px); }
          75%  { transform: translate(340px, 140px); }
          100% { transform: translate(220px, 320px); }
        }
        @keyframes animJuggleOrb2 {
          0%   { transform: translate(380px, 320px); opacity: 1; }
          25%  { transform: translate(340px, 140px); }
          50%  { transform: translate(220px, 320px); }
          75%  { transform: translate(260px, 140px); }
          100% { transform: translate(380px, 320px); }
        }
        @keyframes animJuggleOrb3 {
          0%   { transform: translate(300px, 110px); opacity: 1; }
          33%  { transform: translate(380px, 320px); }
          66%  { transform: translate(220px, 320px); }
          100% { transform: translate(300px, 110px); }
        }

        /* ══════════════════════ 9. MAGIC / SPELL ══════════════════════ */
        .synapse-mascot-rig[data-pose="magic"] .joint-char  { animation: animMagicChar ${duration(1.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="magic"] .joint-arm-r { animation: animMagicArmR ${duration(1.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="magic"] .anim-magic-swirl { animation: animMagicSwirl ${duration(2.4)} infinite linear; transform-origin: 460px 170px; }

        @keyframes animMagicChar {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-6px); }
        }
        @keyframes animMagicArmR {
          0%, 100% { transform: rotate(-55deg); }
          50%      { transform: rotate(-75deg); }
        }
        @keyframes animMagicSwirl {
          0%   { transform: rotate(0deg) scale(0.9); opacity: 0.7; }
          50%  { transform: rotate(180deg) scale(1.1); opacity: 1; }
          100% { transform: rotate(360deg) scale(0.9); opacity: 0.7; }
        }

        /* ══════════════════════ 10. FLEX / CHAMPION ══════════════════════ */
        .synapse-mascot-rig[data-pose="flex"] .joint-char  { animation: animFlexChar ${duration(1.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flex"] .joint-arm-l { animation: animFlexArmL ${duration(1.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="flex"] .joint-arm-r { animation: animFlexArmR ${duration(1.4)} infinite ease-in-out; }

        @keyframes animFlexChar {
          0%, 100% { transform: translateY(0) scale(1); }
          50%      { transform: translateY(-4px) scale(1.03, 0.98); }
        }
        @keyframes animFlexArmL {
          0%, 100% { transform: rotate(125deg); }
          50%      { transform: rotate(135deg); }
        }
        @keyframes animFlexArmR {
          0%, 100% { transform: rotate(-125deg); }
          50%      { transform: rotate(-135deg); }
        }

        /* ══════════════════════ 11. GUITAR / ROCKSTAR ══════════════════════ */
        .synapse-mascot-rig[data-pose="guitar"] .joint-char   { animation: animGuitarChar ${duration(0.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="guitar"] .joint-head   { animation: animGuitarHead ${duration(0.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="guitar"] .joint-arm-l  { animation: animGuitarArmL ${duration(0.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="guitar"] .joint-arm-r  { animation: animGuitarArmR ${duration(0.4)} infinite ease-in-out; }

        @keyframes animGuitarChar {
          0%, 100% { transform: translateY(0) rotate(-2deg); }
          50%      { transform: translateY(-6px) rotate(2deg); }
        }
        @keyframes animGuitarHead {
          0%, 100% { transform: rotate(-8deg); }
          50%      { transform: rotate(8deg); }
        }
        @keyframes animGuitarArmL {
          0%, 100% { transform: rotate(40deg); }
          50%      { transform: rotate(50deg); }
        }
        @keyframes animGuitarArmR {
          0%, 100% { transform: rotate(115deg); }
          50%      { transform: rotate(130deg); }
        }

        /* ══════════════════════ 12. SLEEP / CLOUD ══════════════════════ */
        .synapse-mascot-rig[data-pose="sleep"] .joint-char  { animation: animSleepChar ${duration(3.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="sleep"] .joint-arm-l { animation: animSleepArmL ${duration(3.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="sleep"] .joint-arm-r { animation: animSleepArmR ${duration(3.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="sleep"] .anim-sleep-zzz { animation: animSleepZzz ${duration(2.4)} infinite ease-in-out; }

        @keyframes animSleepChar {
          0%, 100% { transform: translateY(0) scaleY(1); }
          50%      { transform: translateY(-8px) scaleY(1.02); }
        }
        @keyframes animSleepArmL {
          0%, 100% { transform: rotate(-75deg); }
          50%      { transform: rotate(-70deg); }
        }
        @keyframes animSleepArmR {
          0%, 100% { transform: rotate(75deg); }
          50%      { transform: rotate(70deg); }
        }
        @keyframes animSleepZzz {
          0%   { transform: translate(0, 0) scale(0.6); opacity: 0; }
          50%  { opacity: 0.85; }
          100% { transform: translate(25px, -35px) scale(1.1); opacity: 0; }
        }

        /* ══════════════════════ 13. HUG / LOVE ══════════════════════ */
        .synapse-mascot-rig[data-pose="hug"] .joint-char  { animation: animHugChar ${duration(2.0)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="hug"] .joint-arm-l { animation: animHugArmL ${duration(2.0)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="hug"] .joint-arm-r { animation: animHugArmR ${duration(2.0)} infinite ease-in-out; }

        @keyframes animHugChar {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-5px); }
        }
        @keyframes animHugArmL {
          0%, 100% { transform: rotate(-40deg); }
          50%      { transform: rotate(-20deg); }
        }
        @keyframes animHugArmR {
          0%, 100% { transform: rotate(40deg); }
          50%      { transform: rotate(20deg); }
        }

        /* ══════════════════════ 14. LAUGH / GIGGLE ══════════════════════ */
        .synapse-mascot-rig[data-pose="laugh"] .joint-char  { animation: animLaughChar ${duration(0.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="laugh"] .joint-head  { animation: animLaughHead ${duration(0.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="laugh"] .joint-arm-l { animation: animLaughArmL ${duration(0.4)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="laugh"] .joint-arm-r { animation: animLaughArmR ${duration(0.4)} infinite ease-in-out; }

        @keyframes animLaughChar {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          50%      { transform: translateY(-7px) rotate(-1.5deg); }
        }
        @keyframes animLaughHead {
          0%, 100% { transform: rotate(-4deg); }
          50%      { transform: rotate(4deg); }
        }
        @keyframes animLaughArmL {
          0%, 100% { transform: rotate(-110deg); }
          50%      { transform: rotate(-120deg); }
        }
        @keyframes animLaughArmR {
          0%, 100% { transform: rotate(110deg); }
          50%      { transform: rotate(120deg); }
        }

        /* ══════════════════════ 15. NOD-YES / ENCOURAGE ══════════════════════ */
        .synapse-mascot-rig[data-pose="nod-yes"] .joint-char  { animation: animNodChar ${duration(1.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="nod-yes"] .joint-head  { animation: animNodHead ${duration(0.6)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="nod-yes"] .joint-arm-l { animation: animNodArmL ${duration(1.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="nod-yes"] .joint-arm-r { animation: animNodArmR ${duration(1.2)} infinite ease-in-out; }

        @keyframes animNodChar {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-5px); }
        }
        @keyframes animNodHead {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          50%      { transform: translateY(10px) rotate(3deg); }
        }
        @keyframes animNodArmL {
          0%, 100% { transform: rotate(-60deg); }
          50%      { transform: rotate(-50deg); }
        }
        @keyframes animNodArmR {
          0%, 100% { transform: rotate(60deg); }
          50%      { transform: rotate(50deg); }
        }

        /* ══════════════════════ 16. SHAKE-NO / SYMPATHY ══════════════════════ */
        .synapse-mascot-rig[data-pose="shake-no"] .joint-head  { animation: animShakeHead ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="shake-no"] .joint-arm-l { animation: animShakeArmL ${duration(1.8)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="shake-no"] .joint-arm-r { animation: animShakeArmR ${duration(1.8)} infinite ease-in-out; }

        @keyframes animShakeHead {
          0%, 100% { transform: rotate(0deg); }
          25%      { transform: rotate(-8deg); }
          75%      { transform: rotate(8deg); }
        }
        @keyframes animShakeArmL {
          0%, 100% { transform: rotate(-45deg); }
          50%      { transform: rotate(-55deg); }
        }
        @keyframes animShakeArmR {
          0%, 100% { transform: rotate(45deg); }
          50%      { transform: rotate(55deg); }
        }

        /* ══════════════════════ 17. DANCE / PARTY ══════════════════════ */
        .synapse-mascot-rig[data-pose="dance"] .joint-char  { animation: animDanceChar ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="dance"] .joint-head  { animation: animDanceHead ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="dance"] .joint-arm-l { animation: animDanceArmL ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="dance"] .joint-arm-r { animation: animDanceArmR ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="dance"] .joint-leg-l { animation: animDanceLegL ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="dance"] .joint-leg-r { animation: animDanceLegR ${duration(0.9)} infinite ease-in-out; }

        @keyframes animDanceChar {
          0%, 100% { transform: translateX(-6px) rotate(-2deg); }
          50%      { transform: translateX(6px) rotate(2deg); }
        }
        @keyframes animDanceHead {
          0%, 100% { transform: rotate(-4deg); }
          50%      { transform: rotate(4deg); }
        }
        @keyframes animDanceArmL {
          0%, 100% { transform: rotate(-130deg); }
          50%      { transform: rotate(-45deg); }
        }
        @keyframes animDanceArmR {
          0%, 100% { transform: rotate(45deg); }
          50%      { transform: rotate(130deg); }
        }
        @keyframes animDanceLegL {
          0%, 100% { transform: rotate(-4deg); }
          50%      { transform: rotate(4deg); }
        }
        @keyframes animDanceLegR {
          0%, 100% { transform: rotate(-4deg); }
          50%      { transform: rotate(4deg); }
        }

        /* ══════════════════════ 18. HIGHFIVE & CLAP ══════════════════════ */
        .synapse-mascot-rig[data-pose="highfive"] .joint-char  { animation: animHighfiveChar ${duration(1.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="highfive"] .joint-arm-l { animation: animHighfiveArmL ${duration(1.2)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="highfive"] .joint-arm-r { animation: animHighfiveArmR ${duration(1.2)} infinite ease-in-out; }

        @keyframes animHighfiveChar {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          50%      { transform: translateY(-4px) rotate(2deg); }
        }
        @keyframes animHighfiveArmL {
          0%, 100% { transform: rotate(-75deg); }
          50%      { transform: rotate(-65deg); }
        }
        @keyframes animHighfiveArmR {
          0%, 100% { transform: rotate(-115deg); }
          50%      { transform: rotate(-125deg); }
        }

        /* ══════════════════════ 19. WALK / STROLL ══════════════════════ */
        .synapse-mascot-rig[data-pose="walk"] .joint-char  { animation: animWalkChar ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="walk"] .joint-head  { animation: animWalkHead ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="walk"] .joint-arm-l { animation: animWalkArmL ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="walk"] .joint-arm-r { animation: animWalkArmR ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="walk"] .joint-leg-l { animation: animWalkLegL ${duration(0.9)} infinite ease-in-out; }
        .synapse-mascot-rig[data-pose="walk"] .joint-leg-r { animation: animWalkLegR ${duration(0.9)} infinite ease-in-out; }

        @keyframes animWalkChar {
          0%, 50%, 100% { transform: translateY(0); }
          25%, 75%      { transform: translateY(-7px); }
        }
        @keyframes animWalkHead {
          0%, 50%, 100% { transform: rotate(0deg); }
          25%           { transform: rotate(-2.5deg); }
          75%           { transform: rotate(2.5deg); }
        }
        @keyframes animWalkArmL {
          0%, 100% { transform: rotate(-50deg); }
          50%      { transform: rotate(-100deg); }
        }
        @keyframes animWalkArmR {
          0%, 100% { transform: rotate(100deg); }
          50%      { transform: rotate(50deg); }
        }
        @keyframes animWalkLegL {
          0%, 100% { transform: rotate(16deg) scaleY(1); }
          25%      { transform: rotate(2deg) scaleY(0.88); }
          50%      { transform: rotate(-16deg) scaleY(1); }
          75%      { transform: rotate(0deg) scaleY(0.92); }
        }
        @keyframes animWalkLegR {
          0%, 100% { transform: rotate(-16deg) scaleY(1); }
          25%      { transform: rotate(0deg) scaleY(0.92); }
          50%      { transform: rotate(16deg) scaleY(1); }
          75%      { transform: rotate(-2deg) scaleY(0.88); }
        }

        /* ══════════════════════ NATURAL EYE BLINK (ALL POSES) ══════════════════════ */
        .synapse-mascot-rig .anim-mascot-lid { animation: animNaturalBlink 4.2s infinite ease-in-out; transform-origin: 300px 180px; }
        @keyframes animNaturalBlink {
          0%, 94%, 98%, 100% { transform: scaleY(1); }
          96%                { transform: scaleY(0.08); }
        }

        /* ══════════════════════ FLIGHT TRAVERSAL AROUND SCREEN ══════════════════════ */
        .synapse-mascot-flying-active {
          animation: animFlySwoopScreen 8s infinite ease-in-out;
        }
        @keyframes animFlySwoopScreen {
          0%   { transform: translate(-35px, 15px) scale(0.92) rotate(-3deg); }
          25%  { transform: translate(35px, -20px) scale(1.04) rotate(5deg); }
          50%  { transform: translate(10px, 20px) scale(0.96) rotate(-2deg); }
          75%  { transform: translate(-30px, -10px) scale(1.02) rotate(3deg); }
          100% { transform: translate(-35px, 15px) scale(0.92) rotate(-3deg); }
        }

        /* ══════════════════════ REDUCED MOTION OVERRIDE ══════════════════════ */
        @media (prefers-reduced-motion: reduce) {
          .synapse-mascot-rig * {
            animation: none !important;
            transition: none !important;
          }
        }
      `}</style>

      {/* ────────────────────────── BACKGROUND AURA & PROPS ────────────────────────── */}
      {accessory === 'fire' && (
        <g className="joint-char" filter={`url(#${idPrefix}-glow-fire)`}>
          <ellipse cx="300" cy="350" rx="190" ry="240" fill={`url(#${idPrefix}-fire-grad)`} opacity="0.85" />
          <path d="M 180,480 Q 230,220 300,120 Q 370,220 420,480 Z" fill="#f97316" opacity="0.35" />
        </g>
      )}

      {accessory === 'lightning' && (
        <g className="joint-char" filter={`url(#${idPrefix}-glow-lightning)`}>
          <ellipse cx="300" cy="320" rx="200" ry="230" fill="none" stroke="#38bdf8" strokeWidth="4" opacity="0.6" strokeDasharray="16 12" />
          <path d="M 120,200 L 170,280 L 140,290 L 190,380" stroke="#60a5fa" strokeWidth="5" fill="none" strokeLinecap="round" />
          <path d="M 480,200 L 430,280 L 460,290 L 410,380" stroke="#60a5fa" strokeWidth="5" fill="none" strokeLinecap="round" />
        </g>
      )}

      {/* Fluffy Sleeping Cloud */}
      {canonicalPose === 'sleep' && (
        <g transform="translate(300, 520) scale(1.1) translate(-150, -40)">
          <path
            d="M 50,40 Q 20,40 10,20 Q 0,0 25,-15 Q 40,-35 70,-25 Q 90,-45 125,-40 Q 155,-50 185,-30 Q 220,-40 245,-15 Q 275,-10 275,15 Q 280,40 250,40 Z"
            fill="#ffffff"
            stroke="#cbd5e1"
            strokeWidth="3"
            opacity="0.95"
          />
          <ellipse cx="140" cy="20" rx="110" ry="15" fill="#e2e8f0" opacity="0.5" />
        </g>
      )}

      {/* Superhero Flying Cape & Speed Lines */}
      {(accessory === 'cape' || canonicalPose === 'flying') && (
        <g className="joint-char">
          <g className="joint-cape">
            <path
              d="M 230,280 C 140,300 80,380 50,490 C 120,470 190,490 260,460 C 270,390 260,330 250,285 Z"
              fill={`url(#${idPrefix}-cape-grad)`}
              stroke="#1e1b4b"
              strokeWidth="4"
              strokeLinejoin="round"
            />
            <path d="M 240,295 C 180,340 120,420 100,480" stroke="#a78bfa" strokeWidth="3" fill="none" opacity="0.6" />
            <path d="M 250,310 C 210,360 170,430 160,470" stroke="#a78bfa" strokeWidth="3" fill="none" opacity="0.6" />
          </g>
          <g stroke="#ffffff" strokeWidth="3" strokeLinecap="round" opacity="0.7">
            <line x1="60" y1="200" x2="20" y2="200" />
            <line x1="80" y1="260" x2="30" y2="260" />
            <line x1="70" y1="330" x2="10" y2="330" />
          </g>
        </g>
      )}

      {/* ────────────────────────── GROUND SHADOW ────────────────────────── */}
      <g className="joint-shadow">
        <ellipse cx="300" cy="575" rx="140" ry="12" fill={PALETTE.shadow} opacity="0.08" />
      </g>

      {/* ────────────────────────── ARTICULATED CHARACTER ROOT ────────────────────────── */}
      <g className="joint-char">
        {/* ── LEFT LEG & SNEAKER ── */}
        <g className="joint-leg-l">
          <polygon points="250,400 285,400 255,535 225,535" fill={PALETTE.pants} />
          <rect x="222" y="520" width="36" height="15" rx="4" fill={PALETTE.cuff} />
          <path d="M 215,565 C 215,540 270,540 270,565 Z" fill={PALETTE.shoeUpper} />
          <rect x="210" y="565" width="65" height="12" rx="5" fill={PALETTE.shoeSole} />
          <line x1="230" y1="547" x2="255" y2="547" stroke={PALETTE.shoeLace} strokeWidth="3" strokeLinecap="round" />
          <line x1="228" y1="555" x2="257" y2="555" stroke={PALETTE.shoeLace} strokeWidth="3" strokeLinecap="round" />
        </g>

        {/* ── RIGHT LEG & SNEAKER ── */}
        <g className="joint-leg-r">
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

        {/* ══════════════════════ LEFT ARM & GLOVE (LANDING PAGE GEOMETRY) ══════════════════════ */}
        <g className="joint-arm-l">
          <rect x="90" y="295" width="160" height="45" rx="20" fill={PALETTE.armSleeve} />
          <ellipse cx="75" cy="317" rx="22" ry="16" fill={PALETTE.glove} />
          <ellipse cx="85" cy="305" rx="10" ry="7" fill={PALETTE.glove} transform="rotate(-30 85 305)" />
          <rect x="90" y="292" width="15" height="51" rx="4" fill={PALETTE.armCuff} />
        </g>

        {/* ══════════════════════ RIGHT ARM & GLOVE (LANDING PAGE GEOMETRY) ══════════════════════ */}
        <g className="joint-arm-r">
          <rect x="350" y="295" width="160" height="45" rx="20" fill={PALETTE.armSleeve} />
          <ellipse cx="525" cy="317" rx="22" ry="16" fill={PALETTE.glove} />
          <ellipse cx="515" cy="305" rx="10" ry="7" fill={PALETTE.glove} transform="rotate(30 515 305)" />
          <rect x="495" y="292" width="15" height="51" rx="4" fill={PALETTE.armCuff} />

          {/* Magic Wand attached to right glove in magic pose */}
          {(canonicalPose === 'magic' || accessory === 'wand') && (
            <g transform="translate(530, 310) rotate(-45)">
              <rect x="-4" y="-80" width="8" height="90" rx="3" fill="#78350f" stroke="#451a03" strokeWidth="1.5" />
              <polygon points="0,-95 10,-80 -10,-80" fill="#facc15" />
              <circle cx="0" cy="-85" r="10" fill="#fef08a" filter={`url(#${idPrefix}-glow-magic)`} />
            </g>
          )}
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

          {/* ── IDEA LIGHTBULB PROP (FOR THINK / RAISE-EYEBROWS) ── */}
          {canonicalPose === 'think' && (
            <g transform="translate(300, 10) scale(0.75)" className="animate-pulse">
              <circle cx="0" cy="0" r="18" fill="#fef08a" stroke="#ca8a04" strokeWidth="3" />
              <path d="M -8,15 L 8,15 L 5,24 L -5,24 Z" fill="#94a3b8" />
              <line x1="0" y1="-26" x2="0" y2="-34" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
              <line x1="20" y1="-20" x2="26" y2="-26" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
              <line x1="-20" y1="-20" x2="-26" y2="-26" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
            </g>
          )}

          {/* ── HAT / GRADUATION CAP (REALISTIC REMOVAL DURING BOW) ── */}
          {(accessory === 'grad-cap' || accessory === 'hat' || canonicalPose === 'bow') && (
            <g className="joint-hat">
              <polygon
                points="300,20 420,55 300,90 180,55"
                fill="#1e1b4b"
                stroke="#312e81"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              <path d="M 230,68 C 230,105 370,105 370,68 Z" fill="#0f172a" />
              <circle cx="300" cy="55" r="5" fill="#facc15" />
              <path d="M 300,55 Q 360,70 375,100" stroke="#facc15" strokeWidth="3" fill="none" strokeLinecap="round" />
              <rect x="370" y="98" width="10" height="18" rx="2" fill="#eab308" />
            </g>
          )}

          {/* ── ROYAL CROWN ACCESSORY ── */}
          {accessory === 'crown' && (
            <g transform="translate(300, 45) scale(0.95) translate(-50, -50)">
              <path
                d="M 12 55 L 88 55 L 82 22 L 64 36 L 50 12 L 36 36 L 18 22 Z"
                fill={`url(#${idPrefix}-crown-gold)`}
                stroke="#b45309"
                strokeWidth="2.5"
                strokeLinejoin="round"
              />
              <circle cx="50" cy="12" r="5" fill="#ef4444" stroke="#fff" strokeWidth="1.5" />
              <circle cx="18" cy="22" r="4.5" fill="#3b82f6" stroke="#fff" strokeWidth="1.5" />
              <circle cx="82" cy="22" r="4.5" fill="#10b981" stroke="#fff" strokeWidth="1.5" />
              <circle cx="50" cy="50" r="3.5" fill="#3b82f6" />
            </g>
          )}

          {/* ── PARTY HAT ACCESSORY ── */}
          {accessory === 'party-hat' && (
            <g transform="translate(340, 30) rotate(14) scale(0.85) translate(-40, -50)">
              <polygon points="40,15 15,90 65,90" fill="#ec4899" stroke="#9d174d" strokeWidth="2" />
              <polygon points="40,15 28,90 52,90" fill="#f59e0b" />
              <polygon points="40,15 36,90 44,90" fill="#06b6d4" />
              <circle cx="40" cy="14" r="8" fill="#fbbf24" />
            </g>
          )}

          {/* ── FACE FEATURES (EYES, EYEBROWS, MOUTH, BLUSH) ── */}
          <g className="joint-face">
            {/* Blushing Cheeks */}
            <ellipse
              cx="235"
              cy="205"
              rx="16"
              ry="10"
              fill={canonicalPose === 'celebrate' || canonicalPose === 'laugh' ? PALETTE.blushWarm : PALETTE.blush}
              opacity={canonicalPose === 'celebrate' || canonicalPose === 'laugh' ? 0.8 : 0.6}
            />
            <ellipse
              cx="365"
              cy="205"
              rx="16"
              ry="10"
              fill={canonicalPose === 'celebrate' || canonicalPose === 'laugh' ? PALETTE.blushWarm : PALETTE.blush}
              opacity={canonicalPose === 'celebrate' || canonicalPose === 'laugh' ? 0.8 : 0.6}
            />

            {/* ── EYES ── */}
            {canonicalPose === 'bow' || canonicalPose === 'laugh' || canonicalPose === 'sleep' ? (
              /* Joyful closed crescent eyes (^ ^) */
              <g fill="none" stroke={PALETTE.eyePupil} strokeWidth="5" strokeLinecap="round">
                <path d="M 246,184 Q 260,170 274,184" data-eye="L" />
                <path d="M 326,184 Q 340,170 354,184" data-eye="R" />
                {canonicalPose === 'laugh' && (
                  <path d="M 368,188 Q 375,195 372,204 Q 366,198 368,188 Z" fill="#38bdf8" />
                )}
              </g>
            ) : canonicalPose === 'dance' ? (
              /* Playful wink (left eye open, right eye winking ^) */
              <g>
                <g className="anim-mascot-lid">
                  <ellipse cx="260" cy="180" rx="15" ry="15" fill={PALETTE.eyePupil} data-eye="L" />
                  <circle cx="265" cy="174" r="5" fill={PALETTE.eyeHighlight} />
                  <circle cx="256" cy="184" r="2.5" fill={PALETTE.eyeHighlight} />
                </g>
                <path d="M 326,182 Q 340,170 354,182" fill="none" stroke={PALETTE.eyePupil} strokeWidth="5" strokeLinecap="round" data-eye="R" />
              </g>
            ) : (
              /* Standard articulated expressive eyes with highlights & blink */
              <g className="anim-mascot-lid">
                {/* Left Eye */}
                <ellipse cx={canonicalPose === 'think' ? 264 : 260} cy={canonicalPose === 'think' ? 176 : 180} rx="15" ry="15" fill={PALETTE.eyePupil} data-eye="L" />
                <circle cx={canonicalPose === 'think' ? 268 : 265} cy={canonicalPose === 'think' ? 171 : 174} r="5" fill={PALETTE.eyeHighlight} />
                <circle cx={canonicalPose === 'think' ? 260 : 256} cy={canonicalPose === 'think' ? 180 : 184} r="2.5" fill={PALETTE.eyeHighlight} />

                {/* Right Eye */}
                <ellipse cx={canonicalPose === 'think' ? 344 : 340} cy={canonicalPose === 'think' ? 176 : 180} rx="15" ry="15" fill={PALETTE.eyePupil} data-eye="R" />
                <circle cx={canonicalPose === 'think' ? 348 : 345} cy={canonicalPose === 'think' ? 171 : 174} r="5" fill={PALETTE.eyeHighlight} />
                <circle cx={canonicalPose === 'think' ? 340 : 336} cy={canonicalPose === 'think' ? 180 : 184} r="2.5" fill={PALETTE.eyeHighlight} />
              </g>
            )}

            {/* ── EYEBROWS ── */}
            {canonicalPose === 'think' ? (
              /* One eyebrow raised high! */
              <g fill="none" stroke={PALETTE.eyebrow} strokeWidth="4.5" strokeLinecap="round">
                <path d="M 240,132 Q 255,118 272,126" />
                <path d="M 330,146 Q 345,142 355,149" />
              </g>
            ) : canonicalPose === 'shake-no' ? (
              /* Sympathetic curved eyebrows */
              <g fill="none" stroke={PALETTE.eyebrow} strokeWidth="4" strokeLinecap="round">
                <path d="M 245,140 Q 256,146 270,142" />
                <path d="M 330,142 Q 344,146 355,140" />
              </g>
            ) : (
              /* Standard cheerful eyebrows */
              <g fill="none" stroke={PALETTE.eyebrow} strokeWidth="4" strokeLinecap="round">
                <path d="M 245,145 Q 255,135 270,140" />
                <path d="M 330,140 Q 345,135 355,145" />
              </g>
            )}

            {/* ── NOSE ── */}
            <path d="M 297,192 Q 300,197 303,192" fill="none" stroke={PALETTE.nose} strokeWidth="3" strokeLinecap="round" />

            {/* ── MOUTH ── */}
            {speaking ? (
              <g className="mascot-speaking-mouth" style={{ transformOrigin: '300px 218px', animation: reduceMotion ? undefined : 'mascotTalk 320ms ease-in-out infinite alternate' }}>
                <ellipse cx="300" cy="218" rx="15" ry="9" fill={PALETTE.mouthOpen} stroke={PALETTE.mouth} strokeWidth="3" />
                <path d="M 289,215 Q 300,218 311,215" fill="none" stroke={PALETTE.teeth} strokeWidth="3" strokeLinecap="round" />
              </g>
            ) : canonicalPose === 'celebrate' || canonicalPose === 'jump' ? (
              /* Big Open Happy Smile with Tongue & Teeth! */
              <g>
                <path
                  d="M 276,206 Q 300,240 324,206 Z"
                  fill={PALETTE.mouthOpen}
                  stroke={PALETTE.mouth}
                  strokeWidth="3.5"
                  strokeLinejoin="round"
                />
                <path d="M 280,208 Q 300,214 320,208" fill={PALETTE.teeth} stroke={PALETTE.teeth} strokeWidth="3" />
                <path d="M 288,230 Q 300,224 312,230 Q 300,240 288,230 Z" fill={PALETTE.tongue} />
              </g>
            ) : canonicalPose === 'laugh' ? (
              /* Wide Laughing Mouth */
              <path
                d="M 278,206 Q 300,242 322,206 Z"
                fill={PALETTE.mouthOpen}
                stroke={PALETTE.mouth}
                strokeWidth="3.5"
              />
            ) : canonicalPose === 'think' ? (
              /* Contemplative Smirk */
              <path d="M 286,216 Q 302,210 318,220" fill="none" stroke={PALETTE.mouth} strokeWidth="4" strokeLinecap="round" />
            ) : canonicalPose === 'sleep' ? (
              /* Peaceful breathing mouth */
              <path d="M 292,215 Q 300,220 308,215" fill="none" stroke={PALETTE.mouth} strokeWidth="3.5" strokeLinecap="round" />
            ) : (
              /* Standard Warm Smile */
              <path d="M 283,212 Q 300,225 317,212" fill="none" stroke={PALETTE.mouth} strokeWidth="4" strokeLinecap="round" />
            )}

            {/* ── SUNGLASSES ACCESSORY LAYER ── */}
            {(accessory === 'sunglasses' || canonicalPose === 'guitar') && (
              <g transform="translate(300, 180) scale(1.1) translate(-50, -15)">
                <rect x="6" y="6" width="38" height="18" rx="3" fill="#111827" stroke="#f59e0b" strokeWidth="2" />
                <rect x="56" y="6" width="38" height="18" rx="3" fill="#111827" stroke="#f59e0b" strokeWidth="2" />
                <rect x="42" y="10" width="16" height="4" fill="#f59e0b" />
                <rect x="10" y="8" width="6" height="4" fill="#ffffff" opacity="0.9" />
                <rect x="18" y="12" width="4" height="3" fill="#ffffff" opacity="0.8" />
                <rect x="60" y="8" width="6" height="4" fill="#ffffff" opacity="0.9" />
                <rect x="68" y="12" width="4" height="3" fill="#ffffff" opacity="0.8" />
              </g>
            )}
          </g>
        </g>

        {/* ── OPEN BOOK PROP (FOR STUDY POSE) ── */}
        {(canonicalPose === 'study' || accessory === 'book') && (
          <g transform="translate(300, 380) scale(0.95) translate(-75, -45)">
            <path d="M 5,10 Q 75,-5 145,10 L 145,85 Q 75,70 5,85 Z" fill="#1e293b" />
            <path d="M 10,12 Q 75,0 75,80 Q 10,80 10,12 Z" fill={`url(#${idPrefix}-book-grad)`} stroke="#94a3b8" strokeWidth="1.5" />
            <path d="M 140,12 Q 75,0 75,80 Q 140,80 140,12 Z" fill={`url(#${idPrefix}-book-grad)`} stroke="#94a3b8" strokeWidth="1.5" />
            <g stroke="#64748b" strokeWidth="2" strokeLinecap="round" className="anim-study-scan">
              <line x1="20" y1="28" x2="62" y2="28" />
              <line x1="20" y1="40" x2="58" y2="40" />
              <line x1="20" y1="52" x2="64" y2="52" />
              <line x1="88" y1="28" x2="130" y2="28" />
              <line x1="88" y1="40" x2="126" y2="40" />
              <line x1="88" y1="52" x2="132" y2="52" />
            </g>
          </g>
        )}

        {/* ── ELECTRIC GUITAR PROP (FOR ROCKSTAR POSE) ── */}
        {(canonicalPose === 'guitar' || accessory === 'guitar') && (
          <g transform="translate(300, 360) rotate(-28) scale(0.9) translate(-80, -40)">
            <path d="M 20,40 C 0,55 10,95 45,95 C 75,95 85,65 75,40 C 85,25 70,5 50,15 L 140,-45 L 155,-35 L 70,30 Z" fill="#ef4444" stroke="#991b1b" strokeWidth="3" />
            <circle cx="45" cy="55" r="16" fill="#1e293b" />
            <rect x="65" y="10" width="75" height="10" rx="3" fill="#d1d5db" transform="rotate(-36 65 10)" />
            <text x="145" y="-60" fill="#facc15" fontSize="22" fontWeight="bold">♪</text>
            <text x="170" y="-35" fill="#38bdf8" fontSize="18" fontWeight="bold">♫</text>
          </g>
        )}

        {/* ── JUGGLING CASCADE ORBS ── */}
        {canonicalPose === 'juggle' && (
          <g>
            <circle cx="0" cy="0" r="14" fill={`url(#${idPrefix}-orb-1)`} className="anim-juggle-1" filter={`url(#${idPrefix}-glow-magic)`} />
            <circle cx="0" cy="0" r="14" fill={`url(#${idPrefix}-orb-2)`} className="anim-juggle-2" filter={`url(#${idPrefix}-glow-magic)`} />
            <circle cx="0" cy="0" r="14" fill={`url(#${idPrefix}-orb-3)`} className="anim-juggle-3" filter={`url(#${idPrefix}-glow-magic)`} />
          </g>
        )}

        {/* ── MAGIC SWIRLING RUNES ── */}
        {canonicalPose === 'magic' && (
          <g className="anim-magic-swirl">
            <path d="M 430,150 Q 470,130 460,180 Q 440,210 400,190" fill="none" stroke="#38bdf8" strokeWidth="3" strokeDasharray="6 6" />
            <circle cx="460" cy="140" r="4" fill="#f43f5e" />
            <circle cx="410" cy="200" r="5" fill="#facc15" />
            <circle cx="470" cy="190" r="3.5" fill="#a855f7" />
          </g>
        )}

        {/* ── SLEEP DREAM BUBBLE ("Zzz...") ── */}
        {canonicalPose === 'sleep' && (
          <g className="anim-sleep-zzz" transform="translate(370, 110)">
            <ellipse cx="20" cy="0" rx="30" ry="20" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" opacity="0.9" />
            <circle cx="-5" cy="18" r="5" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
            <circle cx="-16" cy="28" r="3" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
            <text x="8" y="6" fill="#6366f1" fontSize="16" fontWeight="black" fontFamily="sans-serif">Zzz</text>
          </g>
        )}

        {/* ── HUG HEARTS ── */}
        {canonicalPose === 'hug' && (
          <g transform="translate(300, 260)">
            <path d="M 0,0 C -15,-20 -35,5 0,30 C 35,5 15,-20 0,0 Z" fill="#f43f5e" opacity="0.75" transform="scale(0.6)" className="animate-bounce" />
          </g>
        )}
      </g>

      {/* ── GOLD MEDAL ACCESSORY ── */}
      {accessory === 'gold-medal' && (
        <g transform="translate(300, 395) scale(0.9) translate(-15, -15)">
          <circle cx="15" cy="15" r="14" fill="#f59e0b" stroke="#fef08a" strokeWidth="2" />
          <path d="M 15,8 L 17,13 L 22,13 L 18,16 L 20,21 L 15,18 L 10,21 L 12,16 L 8,13 L 13,13 Z" fill="#78350f" />
        </g>
      )}

      {/* ── TROPHY ACCESSORY ── */}
      {accessory === 'trophy' && (
        <g transform="translate(370, 310) scale(0.8) translate(-25, -25)">
          <path d="M 12 10 L 38 10 L 34 32 Q 25 40 16 32 Z" fill="#fbbf24" stroke="#b45309" strokeWidth="2" />
          <path d="M 12 14 Q 4 18 12 26" fill="none" stroke="#b45309" strokeWidth="2.5" />
          <path d="M 38 14 Q 46 18 38 26" fill="none" stroke="#b45309" strokeWidth="2.5" />
          <rect x="22" y="36" width="6" height="8" fill="#d97706" />
          <rect x="15" y="44" width="20" height="6" rx="2" fill="#78350f" />
        </g>
      )}
    </svg>
  );
});

/* ────────────────────────── SynapseMascotWalker ────────────────────────── */
export function SynapseMascotWalker({
  size = 56,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  const isReduced = useReducedMotionAfterHydration();

  if (isReduced) {
    return (
      <div className={className} style={{ position: 'absolute', left: '10%', bottom: 0 }}>
        <SynapseMascot pose="idle" size={size} />
      </div>
    );
  }

  return (
    <div
      className={`synapse-mascot-walker-track ${className}`}
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, pointerEvents: 'none' }}
    >
      <style>{`
        @keyframes mascotTrackWalk {
          0%   { left: 2%; transform: scaleX(1); }
          45%  { left: 82%; transform: scaleX(1); }
          50%  { left: 82%; transform: scaleX(1); }
          55%  { left: 82%; transform: scaleX(-1); }
          95%  { left: 2%; transform: scaleX(-1); }
          100% { left: 2%; transform: scaleX(1); }
        }
        .synapse-mascot-walker-inner {
          position: absolute;
          bottom: 0;
          animation: mascotTrackWalk 24s infinite linear;
        }
      `}</style>
      <div className="synapse-mascot-walker-inner">
        <SynapseMascot pose="walk" size={size} />
      </div>
    </div>
  );
}
