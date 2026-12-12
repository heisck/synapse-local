"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from "react";
import { LabelList, Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { MarkerType, ReactFlow, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import { Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTellTutor } from "@/components/widgets/tell-tutor-context";
import { InlineText } from "@/components/workspace/teaching-blocks";
import { readVideoSource } from "@/lib/widgets/check-media-url";
import { DIAGRAM_NODE_WIDTH, layoutDiagram, pickDiagramLayout } from "@/lib/widgets/layout-diagram";
import { placePictureMarks, type PictureMark } from "@/lib/widgets/place-picture-marks";
import { asList } from "@/lib/widgets/widget-catalog";
import { cn } from "@/lib/utils";

const MediaError = ({ message }: { message: string }) => (
  <div data-media-error={message} role="alert" className="flex min-h-32 flex-1 items-center justify-center break-all rounded-lg border border-dashed border-border p-3 text-center text-sm text-muted-foreground">{message}</div>
);

const Credit = ({ caption, credit, source }: { caption?: string; credit?: string; source?: string }) => (caption || credit ? (
  <figcaption className="shrink-0 text-xs text-muted-foreground">
    {caption}
    {caption && credit && " · "}
    {credit && (source ? <a href={source} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{credit}</a> : credit)}
  </figcaption>
) : null);

/** How long a failed picture waits before its one retry: image hosts briefly refuse bursts of requests. */
export const IMAGE_RETRY_MS = 1500;

/** The img's frame inside its padding and the picture's own size, re-read whenever either changes. */
function usePictureFrame(img: HTMLImageElement | null) {
  const [frame, setFrame] = useState({ left: 0, top: 0, width: 0, height: 0, naturalWidth: 0, naturalHeight: 0 });
  useEffect(() => {
    if (!img) return;
    const read = () => {
      const style = getComputedStyle(img);
      const [left, right, top, bottom] = [style.paddingLeft, style.paddingRight, style.paddingTop, style.paddingBottom].map((value) => parseFloat(value) || 0);
      const next = { left: img.offsetLeft + left, top: img.offsetTop + top, width: img.clientWidth - left - right, height: img.clientHeight - top - bottom, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight };
      setFrame((last) => (Object.keys(next) as (keyof typeof next)[]).every((key) => Math.round(last[key]) === Math.round(next[key])) ? last : next);
    };
    read();
    img.addEventListener("load", read);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(img);
    return () => {
      img.removeEventListener("load", read);
      observer?.disconnect();
    };
  }, [img]);
  return frame;
}

/**
 * Numbered pins on parts of a picture, with a key under it. The highlighted pin (the part being talked about) is
 * larger and shows its label on the picture, so the tutor can point at one part after another.
 */
function PictureMarks({ img, marks, highlight, fit }: { img: HTMLImageElement | null; marks: PictureMark[]; highlight?: number; fit: "contain" | "cover" }) {
  const frame = usePictureFrame(img);
  const placed = placePictureMarks(marks, frame, { width: frame.naturalWidth, height: frame.naturalHeight }, fit);
  if (!frame.width) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute overflow-hidden" style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }} data-picture-marks={placed.length}>
      {placed.map((mark) => {
        const hot = mark.index === highlight;
        return (
          <div key={mark.index} className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center" style={{ left: mark.left, top: mark.top, zIndex: hot ? 2 : 1 }} data-mark={mark.index}>
            <span className={cn("flex items-center justify-center rounded-full border-2 border-white font-semibold tabular-nums text-primary-foreground shadow-md transition-all",
              hot ? "size-8 bg-primary text-sm ring-4 ring-primary/40" : "size-6 bg-primary/85 text-xs")}>{mark.index + 1}</span>
            {hot && <span className={cn("absolute whitespace-nowrap rounded-md bg-primary px-2 py-0.5 text-sm font-medium text-primary-foreground shadow-md", mark.x > 60 ? "right-full mr-2" : "left-full ml-2")}>{mark.label}</span>}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A web picture, loaded with no referrer (decision 11). A failed load is tried once more after a pause, since hosts
 * such as Wikimedia briefly refuse bursts; a second failure says so in the box and in the measurement.
 */
export function ImageWidget({ url, alt, caption, credit, source, fit, marks, highlight }: {
  url: string; alt: string; caption?: string; credit?: string; source?: string; fit?: "contain" | "cover"; marks?: PictureMark[]; highlight?: number;
}) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  // 0 first try, 1 waiting to retry, 2 retrying, 3 failed. Kept per url so a new url starts again.
  const [load, setLoad] = useState({ url, stage: 0 });
  const stage = load.url === url ? load.stage : 0;
  useEffect(() => {
    if (stage !== 1) return;
    const timer = setTimeout(() => setLoad({ url, stage: 2 }), IMAGE_RETRY_MS);
    return () => clearTimeout(timer);
  }, [stage, url]);
  const onError = () => {
    if (stage === 0) console.warn("[Media] image failed to load, retrying once", { url });
    else console.error("[Media] image failed to load twice", { url });
    setLoad({ url, stage: stage === 0 ? 1 : 3 });
  };
  return (
    <figure className="relative flex h-full min-h-0 flex-1 flex-col gap-1.5">
      {stage === 3 ? <MediaError message={`Image could not load: ${url}`} /> : stage === 1 ? <div className="min-h-32 flex-1 animate-pulse rounded-lg bg-muted" data-media-retrying="" /> : (
        // eslint-disable-next-line @next/next/no-img-element -- any public host, so next/image (which needs each host configured) can't be used
        <img key={stage} ref={setImg} src={url} alt={alt} referrerPolicy="no-referrer" onError={onError} data-canvas-media="image"
          // A light backdrop: many web diagrams are transparent with black labels, unreadable on the dark theme.
          className={cn("min-h-0 max-h-[60vh] w-full flex-1 rounded-lg bg-white", fit === "cover" ? "object-cover" : "object-contain p-1")} />
      )}
      {/* The pins sit over the img, placed from its offset in this figure: a wrapper around the img collapsed it to a
          thin bar inside a ui box (Chrome sizes an auto-height flex column from the img's zero flex basis). */}
      {marks?.length && stage !== 3 ? <PictureMarks img={img} marks={marks} highlight={highlight} fit={fit ?? "contain"} /> : null}
      {marks?.length ? (
        <ol className="flex shrink-0 flex-wrap gap-x-3 gap-y-1 text-sm" data-mark-key="">
          {marks.map((mark, i) => (
            <li key={i} className={cn("flex items-center gap-1.5 rounded-md px-1", i === highlight ? "bg-primary/15 font-semibold text-foreground" : "text-muted-foreground")}>
              <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold tabular-nums text-primary-foreground">{i + 1}</span>{mark.label}
            </li>
          ))}
        </ol>
      ) : null}
      <Credit caption={caption} credit={credit} source={source} />
    </figure>
  );
}

/** YouTube from the no-cookie domain, or a direct video file. The link was checked (and YouTube asked) before saving. */
export function VideoWidget({ url, title, caption, start }: { url: string; title?: string; caption?: string; start?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  // A file's own width / height, so a box it fills sizes the player (and its controls) to the picture.
  const [ratio, setRatio] = useState<number | null>(null);
  const read = readVideoSource(url);
  if (!read.ok) return <MediaError message={`Video link refused: ${read.error}`} />;
  const source = read.source;
  return (
    <figure className="flex min-h-0 flex-1 flex-col gap-1.5">
      <div data-video-frame="">{source.kind === "youtube" ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${source.id}?rel=0${start ? `&start=${start}` : ""}`}
          title={title ?? "Video"} className="aspect-video w-full rounded-lg border-0" allowFullScreen
          allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox" />
      ) : failed === source.url ? <MediaError message={`Video could not load: ${source.url}`} /> : (
        <video src={`${source.url}${start ? `#t=${start}` : ""}`} controls preload="metadata" onError={() => setFailed(source.url)} data-canvas-media="video" className="w-full rounded-lg"
          onLoadedMetadata={(event) => { const { videoWidth, videoHeight } = event.currentTarget; if (videoWidth && videoHeight) setRatio(videoWidth / videoHeight); }}
          style={ratio ? ({ "--video-ratio": ratio } as CSSProperties) : undefined} />
      )}</div>
      <Credit caption={caption ?? title} />
    </figure>
  );
}

type ChartProps = {
  type: "bar" | "line" | "area" | "pie" | "scatter"; labels: (string | number)[]; series: { name: string; values: number[] }[];
  xLabel?: string; yLabel?: string; stacked?: boolean;
};
const seriesColor = (i: number) => `var(--chart-${(i % 8) + 1})`;
const axis = { stroke: "var(--border)", tick: { fill: "var(--muted-foreground)", fontSize: 12 }, tickLine: false } as const;
const tooltipStyle = { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--popover-foreground)", fontSize: 12 };

/** Recharts with the validated fixed-order palette; tooltips always, a legend only for two or more series. */
/** The chart fills its box (at least 240 px), so a chart box is never a small chart in a big frame. */
export function ChartWidget({ type, labels, series, xLabel, yLabel, stacked }: ChartProps) {
  const rows = useMemo(() => labels.map((label, i) => ({ label, ...Object.fromEntries(series.map((s, j) => [`s${j}`, s.values[i]])) })), [labels, series]);
  // itemSorter null: series order, not alphabetical (Recharts' default), so colour order matches the data.
  const legend = series.length > 1 ? <Legend itemSorter={null} wrapperStyle={{ fontSize: 12, color: "var(--foreground)" }} /> : null;
  const tooltip = <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--muted)", opacity: 0.4 }} />;
  const xAxis = <XAxis dataKey="label" {...axis} label={xLabel ? { value: xLabel, position: "insideBottom", offset: -4, fill: "var(--muted-foreground)", fontSize: 12 } : undefined} />;
  const yAxis = <YAxis {...axis} width={48} label={yLabel ? { value: yLabel, angle: -90, position: "insideLeft", fill: "var(--muted-foreground)", fontSize: 12 } : undefined} />;
  const grid = <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />;
  const margin = { top: 8, right: 12, bottom: xLabel ? 16 : 4, left: 0 };
  const directLabels = series.length === 1 && labels.length <= 8 && !stacked;
  const chart = (() => {
    switch (type) {
      case "pie":
        return (
          <PieChart>
            <Pie data={labels.map((label, i) => ({ name: String(label), value: series[0].values[i] }))} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="80%" paddingAngle={1} stroke="var(--card)" strokeWidth={2}>
              {labels.map((_, i) => <Cell key={i} fill={seriesColor(i)} />)}
            </Pie>
            {tooltip}<Legend itemSorter={null} wrapperStyle={{ fontSize: 12, color: "var(--foreground)" }} />
          </PieChart>
        );
      case "scatter":
        return (
          <ScatterChart margin={margin}>
            {grid}
            <XAxis type="number" dataKey="x" name={xLabel ?? "x"} {...axis} />
            <YAxis type="number" dataKey="y" name={yLabel ?? "y"} {...axis} width={48} />
            {tooltip}{legend}
            {series.map((s, j) => <Scatter key={j} name={s.name} data={labels.map((x, i) => ({ x, y: s.values[i] }))} fill={seriesColor(j)} />)}
          </ScatterChart>
        );
      case "line":
        return <LineChart data={rows} margin={margin}>{grid}{xAxis}{yAxis}{tooltip}{legend}{series.map((s, j) => <Line key={j} dataKey={`s${j}`} name={s.name} stroke={seriesColor(j)} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 5 }} type="monotone" />)}</LineChart>;
      case "area":
        return <AreaChart data={rows} margin={margin}>{grid}{xAxis}{yAxis}{tooltip}{legend}{series.map((s, j) => <Area key={j} dataKey={`s${j}`} name={s.name} stroke={seriesColor(j)} fill={seriesColor(j)} fillOpacity={0.2} strokeWidth={2} type="monotone" stackId={stacked ? "a" : undefined} />)}</AreaChart>;
      default:
        return <BarChart data={rows} margin={{ ...margin, top: directLabels ? 22 : margin.top }}>{grid}{xAxis}{yAxis}{tooltip}{legend}{series.map((s, j) => (
          <Bar key={j} dataKey={`s${j}`} name={s.name} fill={seriesColor(j)} radius={stacked && j < series.length - 1 ? 0 : [4, 4, 0, 0]} maxBarSize={56} stackId={stacked ? "a" : undefined} stroke="var(--card)" strokeWidth={stacked ? 2 : 0}>
            {/* One series and few bars: each value printed on its bar, so nobody has to read it off the axis. */}
            {directLabels && <LabelList dataKey={`s${j}`} position="top" fill="var(--foreground)" fontSize={12} formatter={(value: unknown) => (typeof value === "number" ? value.toLocaleString() : String(value ?? ""))} />}
          </Bar>
        ))}</BarChart>;
    }
  })();
  return <div data-chart={type} className="h-full min-h-60 w-full"><ResponsiveContainer width="100%" height="100%">{chart}</ResponsiveContainer></div>;
}

type DiagramProps = {
  nodes: { id: string; label?: string }[]; edges?: { from: string; to: string; label?: string }[];
  direction?: "down" | "right"; directed?: boolean; highlight?: string | string[];
};

/** A tree or graph, laid out in layers; highlighted nodes (e.g. visited in BFS) take the primary colour. */
export function DiagramWidget({ nodes, edges = [], direction: asked, directed = true, highlight }: DiagramProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<ReactFlowInstance | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  // fitView only fits once; boxes grow into free cells and animate, so fit again whenever the box changes size.
  useEffect(() => {
    const element = boxRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setBox((last) => {
        const next = { width: Math.round(element.clientWidth), height: Math.round(element.clientHeight) };
        return next.width === last.width && next.height === last.height ? last : next;
      });
      void flowRef.current?.fitView();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const picked = useMemo(() => (asked ? { direction: asked, rows: 1 } : pickDiagramLayout(nodes, edges, box)), [asked, nodes, edges, box]);
  const { direction, rows } = picked;
  useEffect(() => { void flowRef.current?.fitView(); }, [direction, rows]);
  const flow = useMemo(() => {
    const positions = layoutDiagram(nodes, edges, direction, rows);
    const [source, target] = direction === "down" ? (["bottom", "top"] as const) : (["right", "left"] as const);
    const flowNodes: Node[] = nodes.map((node) => ({
      id: node.id, position: positions.get(node.id)!, data: { label: node.label ?? node.id },
      sourcePosition: source as Node["sourcePosition"], targetPosition: target as Node["targetPosition"],
      style: asList(highlight).includes(node.id)
        ? { background: "color-mix(in oklch, var(--primary) 22%, var(--card))", color: "var(--card-foreground)", border: "2px solid var(--primary)", borderRadius: 10, fontSize: 13, width: DIAGRAM_NODE_WIDTH }
        : { background: "var(--card)", color: "var(--card-foreground)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 13, width: DIAGRAM_NODE_WIDTH },
    }));
    // An edge that wraps to the start of the next row runs back along the gap between rows, as right angles, instead of
    // a diagonal cutting across the drawing.
    const wraps = (edge: { from: string; to: string }) => rows > 1 && (positions.get(edge.to)?.x ?? 0) <= (positions.get(edge.from)?.x ?? 0);
    const flowEdges: Edge[] = edges.map((edge, i) => ({
      id: `e${i}`, source: edge.from, target: edge.to, label: edge.label, ...(wraps(edge) ? { type: "smoothstep" } : {}),
      style: { stroke: "var(--muted-foreground)", strokeWidth: 1.5 },
      labelStyle: { fill: "var(--foreground)", fontSize: 11 }, labelBgStyle: { fill: "var(--card)" },
      ...(directed ? { markerEnd: { type: MarkerType.ArrowClosed, color: "var(--muted-foreground)" } } : {}),
    }));
    return { flowNodes, flowEdges };
  }, [nodes, edges, direction, rows, directed, highlight]);
  return (
    // Read-only diagram: React Flow's connection handles are made invisible through its own colour variables.
    <div ref={boxRef} data-diagram="" data-direction={direction} className="h-full min-h-72 w-full" style={{ ["--xy-handle-background-color" as string]: "transparent", ["--xy-handle-border-color" as string]: "transparent" }}>
      <ReactFlow nodes={flow.flowNodes} edges={flow.flowEdges} fitView proOptions={{ hideAttribution: true }} onInit={(instance) => { flowRef.current = instance; }} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} zoomOnScroll={false} preventScrolling={false}
        className="!bg-transparent" />
    </div>
  );
}

type QuizProps = { title?: string; questions: { question: string; options: string[]; answer: number; explanation?: string }[] };

/** One question at a time with instant feedback; when the last is answered the tutor hears the score and the misses. */
/** Decision 41: the quiz plays itself, as the learner may be watching on a TV. A right answer moves on after this long. */
export const QUIZ_RIGHT_ADVANCE_MS = 1200;
/** A wrong answer stays this long so its explanation can be read (a click on the feedback skips it). */
export const QUIZ_WRONG_ADVANCE_MS = 6000;

export function QuizWidget({ title, questions }: QuizProps) {
  const tellTutor = useTellTutor();
  const [chosen, setChosen] = useState<(number | null)[]>(() => questions.map(() => null));
  const [index, setIndex] = useState(0);
  const finished = index >= questions.length;
  const score = chosen.filter((choice, i) => choice === questions[i].answer).length;
  const pick = finished ? null : chosen[index];
  const right = pick !== null && pick === questions[index]?.answer;
  const choose = (option: number) => setChosen((prev) => prev.map((value, i) => (i === index && value === null ? option : value)));
  const advance = () => {
    if (index + 1 < questions.length) return setIndex(index + 1);
    setIndex(questions.length);
    const missed = questions.map((q, i) => ({ q, pick: chosen[i] })).filter(({ q, pick }) => pick !== q.answer)
      .map(({ q, pick }) => `"${q.question.slice(0, 60)}" (chose "${q.options[pick ?? 0]?.slice(0, 30)}", answer "${q.options[q.answer].slice(0, 30)}")`);
    // A perfect score shows a trophy (phase 8 decision 12); the tutor is told it is on screen so it can say well done.
    const perfect = missed.length ? ` Missed: ${missed.join("; ")}.` : " All right: the box shows a trophy.";
    tellTutor(`I finished the quiz${title ? ` "${title.slice(0, 40)}"` : ""}: ${score} of ${questions.length} right.${perfect}`);
  };
  const advanceLater = useEffectEvent(advance);
  useEffect(() => {
    if (pick === null) return;
    const timer = setTimeout(() => advanceLater(), right ? QUIZ_RIGHT_ADVANCE_MS : QUIZ_WRONG_ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [index, pick, right]);

  if (finished) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm" data-quiz-score={`${score}/${questions.length}`}>
        {score === questions.length && (
          <Trophy data-quiz-trophy="" aria-hidden strokeWidth={1.6} className="size-14 text-[var(--chart-4)] [animation:quiz-trophy_600ms_cubic-bezier(0.34,1.56,0.64,1)_both]" />
        )}
        {title && <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{title}</p>}
        <p className="text-4xl font-semibold tabular-nums">{score} / {questions.length}</p>
        <p className="text-muted-foreground">{score === questions.length ? "Every answer right. Trophy earned." : "Next, the ones you missed."}</p>
        <Button size="sm" variant="ghost" className="mt-1 text-muted-foreground" onClick={() => { setChosen(questions.map(() => null)); setIndex(0); }}>Try again</Button>
      </div>
    );
  }
  const q = questions[index];
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center text-sm" data-quiz-question={index}>
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{title ? `${title} · ` : ""}Question {index + 1} of {questions.length}</p>
      <p className="max-w-[60ch] text-base font-medium leading-relaxed"><InlineText text={q.question} /></p>
      <div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Options">
        {q.options.map((option, i) => (
          <button key={i} type="button" disabled={pick !== null} onClick={() => choose(i)}
            className={cn("w-fit max-w-full rounded-lg border px-4 py-2 transition-colors",
              pick === null ? "border-border hover:bg-accent"
                : i === q.answer ? "border-[var(--chart-3)] bg-[color-mix(in_oklab,var(--chart-3)_18%,transparent)] text-foreground"
                  : i === pick ? "border-destructive bg-destructive/15" : "border-border opacity-50")}>
            <InlineText text={option} />
          </button>
        ))}
      </div>
      {pick !== null && (
        <div role="status" onClick={right ? undefined : advance}
          className={cn("flex max-w-[60ch] flex-col items-center gap-2", !right && "cursor-pointer")}>
          <p className={right ? "font-medium text-[var(--chart-3)]" : "text-foreground"}>
            <span className={right ? "" : "font-medium text-destructive"}>{right ? "Correct." : "Not quite."}</span>
            {!right && q.explanation && <> <InlineText text={q.explanation} /></>}
          </p>
          {!right && <span aria-hidden className="block h-1 w-40 origin-left rounded-full bg-muted-foreground/40 [animation:quiz-countdown_6s_linear_forwards]" />}
        </div>
      )}
    </div>
  );
}
