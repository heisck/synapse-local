"use client";

import { useMemo, useRef } from "react";
import {
  BookOpen,
  Check,
  ClipboardCheck,
  Crown,
  Loader2,
  Lock,
  Presentation,
  Star,
  Trophy,
} from "lucide-react";
import { playStepTap } from "@/lib/plan/plan-sounds";
import {
  findNextUnlockedNodeId,
  listAllTrailNodes,
  type CoursePlanMap,
  type PlanProgress,
  type PlanTrailNode,
} from "@/lib/plan/plan-types";
import { pickTrailWorld } from "@/lib/plan/trail-scenery";
import { cn } from "@/lib/utils";
import { PlanTrailScenery } from "./plan-trail-scenery";

const NODE_SPACING_X = 192;
const TRAIL_PADDING_X = 156;
/** Exact 1:1 coordinate height (1 SVG unit === 1 CSS px) so road, pedestals, and checkpoint stems align with zero drift. */
const STAGE_HEIGHT = 640;
const PATH_CENTER_Y = 332;
const PATH_WAVE_AMPLITUDE = 96;
const NORMAL_RADIUS = 34;
const MILESTONE_RADIUS = 41;
const CHECKPOINT_OFFSET_ABOVE = 116;
const CHECKPOINT_OFFSET_BELOW = 128;

function computeNodePositions(nodes: PlanTrailNode[], phaseOffset: number) {
  return nodes.map((node, i) => {
    const x = TRAIL_PADDING_X + i * NODE_SPACING_X;
    const phase = i * 1.02 + phaseOffset;
    const y = Math.round(PATH_CENTER_Y + Math.sin(phase) * PATH_WAVE_AMPLITUDE);
    return { node, x, y };
  });
}

function buildSmoothSvgPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

/** Distinct, unmistakable icon for every trail node type (no ambiguous sparkles/twinkles). */
function kindMeta(kind: PlanTrailNode["kind"]) {
  switch (kind) {
    case "lesson":
      return { label: "Lesson", icon: BookOpen };
    case "illustration":
      return { label: "Worked Illustration", icon: Presentation };
    case "activity":
      return { label: "Practice", icon: ClipboardCheck };
    case "exam":
      return { label: "Section Exam", icon: Trophy };
    case "recap":
      return { label: "Course Mastery", icon: Crown };
  }
}

/**
 * Full-bleed scenic winding trail using exact 1:1 SVG/CSS coordinates:
 * - Deterministically selects one of 28 theme-obeying illustrated SVG worlds (sky, sun/moon, birds, clouds, trees)
 *   per uploaded document fingerprint.
 * - Every 3D circular pedestal sits mathematically centered on `(x, y)` of the SVG road.
 * - Every Section checkpoint stem touches the exact outer rim of its circular pedestal on one end,
 *   and terminates cleanly at the dot on the touching border of the Section checkpoint card on the other end.
 */
export function PlanTrailMap({
  map,
  progress,
  cachedNodeIds = [],
  loadingNodeId,
  onSelectNode,
}: {
  map: CoursePlanMap;
  progress: PlanProgress;
  cachedNodeIds?: readonly string[];
  loadingNodeId: string | null;
  onSelectNode: (node: PlanTrailNode) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const world = useMemo(() => pickTrailWorld(map.fingerprint || map.title), [map.fingerprint, map.title]);
  const allNodes = useMemo(() => listAllTrailNodes(map), [map]);
  const nextUnlockedId = useMemo(() => findNextUnlockedNodeId(map, progress), [map, progress]);
  const cachedSet = useMemo(() => new Set(cachedNodeIds), [cachedNodeIds]);

  const positions = useMemo(() => computeNodePositions(allNodes, world.wavePhaseOffset), [allNodes, world.wavePhaseOffset]);
  const totalWidth = Math.max(1080, TRAIL_PADDING_X * 2 + Math.max(0, allNodes.length - 1) * NODE_SPACING_X);
  const svgPath = useMemo(() => buildSmoothSvgPath(positions), [positions]);

  // Unlock up to the next incomplete node, plus one step past the furthest already-built node so testing
  // level-by-level (1 -> 2 -> 3) works smoothly without wasting calls on untouched nodes.
  const unlockedBoundaryIndex = useMemo(() => {
    let boundary = 0;
    if (nextUnlockedId) {
      const found = allNodes.findIndex((n) => n.id === nextUnlockedId);
      if (found >= 0) boundary = Math.max(boundary, found);
    }
    for (let i = 0; i < allNodes.length; i++) {
      if (cachedSet.has(allNodes[i].id)) {
        boundary = Math.max(boundary, Math.min(allNodes.length - 1, i + 1));
      }
    }
    return boundary;
  }, [allNodes, nextUnlockedId, cachedSet]);

  // Anchor every Section checkpoint directly to its first circular pedestal with identical edge-to-edge geometry.
  const sectionCheckpoints = useMemo(() => {
    return map.sections
      .map((section, idx) => {
        const firstNode = section.nodes[0];
        if (!firstNode) return null;
        const pos = positions.find((p) => p.node.id === firstNode.id);
        if (!pos) return null;
        const radius = firstNode.milestone ? MILESTONE_RADIUS : NORMAL_RADIUS;
        const placeAbove = pos.y >= PATH_CENTER_Y - 10;
        const circleEdgeY = placeAbove ? pos.y - radius : pos.y + radius;
        const cardEdgeY = placeAbove
          ? pos.y - CHECKPOINT_OFFSET_ABOVE
          : pos.y + CHECKPOINT_OFFSET_BELOW;
        return { section, idx, x: pos.x, circleEdgeY, cardEdgeY, placeAbove };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [map.sections, positions]);

  const belowCheckpointNodeIds = useMemo(
    () => new Set(sectionCheckpoints.filter((cp) => !cp.placeAbove).map((cp) => cp.section.nodes[0]?.id)),
    [sectionCheckpoints],
  );

  return (
    <div
      ref={scrollRef}
      data-trail-world={world.id}
      onWheel={(e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && scrollRef.current) {
          scrollRef.current.scrollLeft += e.deltaY;
        }
      }}
      style={{
        background: `linear-gradient(180deg, color-mix(in oklch, ${world.skyTint} 15%, var(--background)) 0%, color-mix(in oklch, ${world.skyTint} 5%, var(--background)) 38%, var(--background) 66%, color-mix(in oklch, var(--primary) 9%, var(--background)) 100%)`,
      }}
      className="relative flex h-full w-full items-center overflow-x-auto overflow-y-hidden"
    >
      {/* Exact 1:1 coordinate plane: width=totalWidth, height=STAGE_HEIGHT (zero stretching!) */}
      <div
        className="relative my-auto shrink-0"
        style={{ width: `${totalWidth}px`, height: `${STAGE_HEIGHT}px` }}
      >
        <svg
          aria-hidden="true"
          width={totalWidth}
          height={STAGE_HEIGHT}
          viewBox={`0 0 ${totalWidth} ${STAGE_HEIGHT}`}
          className="pointer-events-none absolute inset-0"
        >
          <defs>
            <linearGradient id="synapse-road-fill" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.36" />
              <stop offset="50%" stopColor="var(--primary)" stopOpacity="0.48" />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.34" />
            </linearGradient>
          </defs>

          {/* One of 28 distinct sky + birds + sun/moon + clouds + layered trees SVG worlds */}
          <PlanTrailScenery world={world} width={totalWidth} />

          {/* Tactile 3D-edged winding trail road */}
          {svgPath && (
            <>
              <path
                d={svgPath}
                transform="translate(0, 9)"
                fill="none"
                stroke="var(--foreground)"
                strokeOpacity="0.11"
                strokeWidth="44"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={svgPath}
                fill="none"
                stroke="var(--card)"
                strokeOpacity="0.90"
                strokeWidth="42"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={svgPath}
                fill="none"
                stroke="url(#synapse-road-fill)"
                strokeWidth="28"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={svgPath}
                fill="none"
                stroke="var(--background)"
                strokeOpacity="0.55"
                strokeWidth="3"
                strokeDasharray="10 14"
                strokeLinecap="round"
              />
            </>
          )}

          {/* Exact edge-to-edge vertical stems joining each circular pedestal straight to its Section checkpoint card */}
          {sectionCheckpoints.map((cp) => (
            <line
              key={`stem-${cp.section.id}`}
              x1={cp.x}
              y1={cp.circleEdgeY}
              x2={cp.x}
              y2={cp.cardEdgeY}
              stroke="var(--primary)"
              strokeOpacity="0.72"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          ))}
        </svg>

        {/* Anchored Section Checkpoints — the touch-point dot sits cleanly on the card edge meeting the stem */}
        {sectionCheckpoints.map((cp) => (
          <div
            key={cp.section.id}
            style={{
              left: `${cp.x}px`,
              top: `${cp.cardEdgeY}px`,
            }}
            className={cn(
              "pointer-events-none absolute z-20 -translate-x-1/2",
              cp.placeAbove ? "-translate-y-full" : "translate-y-0",
            )}
          >
            <div className="relative max-w-[232px] rounded-2xl border border-primary/40 bg-card/95 px-4 py-2 text-center shadow-sm backdrop-blur-sm">
              {/* Consistent touch-point anchor dot embedded right on the border where the stem meets the card */}
              <span
                aria-hidden="true"
                className={cn(
                  "absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-card bg-primary shadow-xs",
                  cp.placeAbove ? "-bottom-[5px]" : "-top-[5px]",
                )}
              />
              <p className="text-[10px] font-bold uppercase tracking-wider text-primary">
                Section {cp.idx + 1}
              </p>
              <p className="truncate text-xs font-semibold text-foreground">{cp.section.title}</p>
            </div>
          </div>
        ))}

        {/* 3D-Beveled Sculpted Circular Pedestals — button center locked to exact (x, y) */}
        {positions.map(({ node, x, y }, idx) => {
          const done = progress.completedNodes[node.id];
          const isCurrent = node.id === nextUnlockedId;
          const isLocked = !done && idx > unlockedBoundaryIndex;
          const isLoading = loadingNodeId === node.id;
          const isMilestone = Boolean(node.milestone);
          const meta = kindMeta(node.kind);
          const Icon = meta.icon;

          return (
            <div
              key={node.id}
              style={{ left: `${x}px`, top: `${y}px` }}
              className="absolute z-10 -translate-x-1/2 -translate-y-1/2"
            >
              {/* Floating 3D golden stars or Start badge positioned cleanly above the circle */}
              {done ? (
                <div className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 flex -translate-x-1/2 items-end justify-center gap-0.5">
                  {[1, 2, 3].map((s) => (
                    <Star
                      key={s}
                      className={cn(
                        s === 2 ? "-translate-y-1 h-5 w-5" : "h-4 w-4",
                        s <= done.stars
                          ? "fill-amber-400 text-amber-500 drop-shadow-[0_2px_2px_rgba(0,0,0,0.22)]"
                          : "fill-muted text-muted-foreground/30",
                      )}
                    />
                  ))}
                </div>
              ) : isCurrent ? (
                <div className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2">
                  <span className="rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary-foreground shadow-sm">
                    Start
                  </span>
                </div>
              ) : null}

              {/* 3D Sculpted Stone/Ceramic Pedestal Button */}
              <button
                type="button"
                data-testid={`trail-node-${node.index}`}
                disabled={isLocked || loadingNodeId !== null}
                onClick={() => {
                  if (isLocked || loadingNodeId !== null) return;
                  playStepTap();
                  onSelectNode(node);
                }}
                title={`${node.title} · ${meta.label}`}
                aria-label={`Level ${node.index}: ${node.title} (${meta.label}${isLocked ? ", locked" : done ? `, completed with ${done.stars} stars` : ", unlocked"})`}
                className={cn(
                  "group relative flex items-center justify-center rounded-full border-2 transition-all duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/40",
                  isMilestone ? "h-[82px] w-[82px]" : "h-[68px] w-[68px]",
                  done &&
                    "border-primary/90 bg-gradient-to-b from-primary to-primary/85 text-primary-foreground shadow-[0_7px_0_0_color-mix(in_oklch,var(--primary)_62%,black),0_12px_18px_rgba(0,0,0,0.24),inset_0_2px_1px_rgba(255,255,255,0.38)] hover:-translate-y-0.5 active:translate-y-1 active:shadow-[0_2px_0_0_color-mix(in_oklch,var(--primary)_62%,black),0_4px_8px_rgba(0,0,0,0.2)]",
                  isCurrent &&
                    !done &&
                    "border-primary bg-gradient-to-b from-card to-secondary text-primary ring-4 ring-primary/25 shadow-[0_7px_0_0_color-mix(in_oklch,var(--primary)_72%,black),0_14px_22px_rgba(0,0,0,0.22),inset_0_2px_2px_rgba(255,255,255,0.45)] hover:-translate-y-0.5 hover:scale-[1.03] active:translate-y-1 active:shadow-[0_2px_0_0_color-mix(in_oklch,var(--primary)_72%,black)]",
                  !done &&
                    !isCurrent &&
                    !isLocked &&
                    "border-primary/65 bg-gradient-to-b from-card to-secondary text-foreground shadow-[0_7px_0_0_var(--border),0_11px_16px_rgba(0,0,0,0.18),inset_0_2px_1px_rgba(255,255,255,0.3)] hover:-translate-y-0.5 active:translate-y-1",
                  isLocked &&
                    "cursor-not-allowed border-border bg-gradient-to-b from-secondary to-muted text-muted-foreground shadow-[0_7px_0_0_color-mix(in_oklch,var(--border)_75%,black),0_10px_14px_rgba(0,0,0,0.18),inset_0_1px_1px_rgba(255,255,255,0.15)]",
                )}
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-[5px] rounded-full border border-white/15 dark:border-white/10"
                />

                {isLoading ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : isLocked ? (
                  <Lock className="h-5 w-5" />
                ) : isMilestone ? (
                  <Icon className="h-7 w-7 drop-shadow-xs" />
                ) : (
                  <span className="text-xl font-extrabold tracking-tight">{node.index}</span>
                )}

                {/* Crisp corner kind medallion */}
                <span
                  className={cn(
                    "absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-card shadow-sm",
                    done
                      ? "bg-emerald-500 text-white"
                      : isLocked
                        ? "bg-muted text-muted-foreground"
                        : "bg-card text-primary",
                  )}
                >
                  {done ? <Check className="h-3.5 w-3.5" strokeWidth={2.75} /> : <Icon className="h-3.5 w-3.5" />}
                </span>
              </button>

              {/* Centered 2-line title positioned cleanly below the circle without shifting circle geometry */}
              <p
                className={cn(
                  "pointer-events-none absolute left-1/2 top-[calc(100%+14px)] line-clamp-2 w-36 -translate-x-1/2 text-center text-xs font-medium leading-snug text-foreground/90",
                  belowCheckpointNodeIds.has(node.id) && "rounded-md bg-background/80 px-1.5 py-0.5 backdrop-blur-[2px]",
                )}
              >
                {node.title}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
