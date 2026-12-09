"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LabelList, Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { MarkerType, ReactFlow, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import { Button } from "@/components/ui/button";
import { useTellTutor } from "@/components/widgets/tell-tutor-context";
import { InlineText } from "@/components/workspace/teaching-blocks";
import { readVideoSource } from "@/lib/widgets/check-media-url";
import { DIAGRAM_NODE_WIDTH, layoutDiagram, pickDiagramLayout } from "@/lib/widgets/layout-diagram";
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

/**
 * A web picture, loaded with no referrer (decision 11). A failed load is tried once more after a pause, since hosts
 * such as Wikimedia briefly refuse bursts; a second failure says so in the box and in the measurement.
 */
export function ImageWidget({ url, alt, caption, credit, source, fit }: { url: string; alt: string; caption?: string; credit?: string; source?: string; fit?: "contain" | "cover" }) {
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
    <figure className="flex h-full min-h-0 flex-1 flex-col gap-1.5">
      {stage === 3 ? <MediaError message={`Image could not load: ${url}`} /> : stage === 1 ? <div className="min-h-32 flex-1 animate-pulse rounded-lg bg-muted" data-media-retrying="" /> : (
        // eslint-disable-next-line @next/next/no-img-element -- any public host, so next/image (which needs each host configured) can't be used
        <img key={stage} src={url} alt={alt} referrerPolicy="no-referrer" onError={onError} data-canvas-media="image"
          // A light backdrop: many web diagrams are transparent with black labels, unreadable on the dark theme.
          className={cn("min-h-0 max-h-[60vh] w-full flex-1 rounded-lg bg-white", fit === "cover" ? "object-cover" : "object-contain p-1")} />
      )}
      <Credit caption={caption} credit={credit} source={source} />
    </figure>
  );
}

/** YouTube from the no-cookie domain, or a direct video file. The link was checked (and YouTube asked) before saving. */
export function VideoWidget({ url, title, caption, start }: { url: string; title?: string; caption?: string; start?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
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
        <video src={`${source.url}${start ? `#t=${start}` : ""}`} controls preload="metadata" onError={() => setFailed(source.url)} data-canvas-media="video" className="w-full rounded-lg" />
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
      <ReactFlow nodes={flow.flowNodes} edges={flow.flowEdges} fitView onInit={(instance) => { flowRef.current = instance; }} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} zoomOnScroll={false} preventScrolling={false}
        className="!bg-transparent" />
    </div>
  );
}

type QuizProps = { title?: string; questions: { question: string; options: string[]; answer: number; explanation?: string }[] };

/** One question at a time with instant feedback; when the last is answered the tutor hears the score and the misses. */
export function QuizWidget({ title, questions }: QuizProps) {
  const tellTutor = useTellTutor();
  const [chosen, setChosen] = useState<(number | null)[]>(() => questions.map(() => null));
  const [index, setIndex] = useState(0);
  const finished = index >= questions.length;
  const score = chosen.filter((choice, i) => choice === questions[i].answer).length;
  const choose = (option: number) => setChosen((prev) => prev.map((value, i) => (i === index && value === null ? option : value)));
  const next = () => {
    if (index + 1 < questions.length) return setIndex(index + 1);
    setIndex(questions.length);
    const missed = questions.map((q, i) => ({ q, pick: chosen[i] })).filter(({ q, pick }) => pick !== q.answer)
      .map(({ q, pick }) => `"${q.question.slice(0, 60)}" (chose "${q.options[pick ?? 0]?.slice(0, 30)}", answer "${q.options[q.answer].slice(0, 30)}")`);
    tellTutor(`I finished the quiz${title ? ` "${title.slice(0, 40)}"` : ""}: ${score} of ${questions.length} right.${missed.length ? ` Missed: ${missed.join("; ")}.` : ""}`);
  };
  if (finished) {
    return (
      <div className="flex flex-col items-start gap-3 text-sm" data-quiz-score={`${score}/${questions.length}`}>
        <p className="text-2xl font-semibold tabular-nums">{score} / {questions.length}</p>
        <p className="text-muted-foreground">{score === questions.length ? "All right. Nice work." : "Review the ones you missed, then try again."}</p>
        <Button size="sm" variant="outline" onClick={() => { setChosen(questions.map(() => null)); setIndex(0); }}>Try again</Button>
      </div>
    );
  }
  const q = questions[index];
  const pick = chosen[index];
  return (
    <div className="flex flex-col gap-3 text-sm" data-quiz-question={index}>
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{title ? `${title} · ` : ""}Question {index + 1} of {questions.length}</p>
      <p className="font-medium leading-relaxed"><InlineText text={q.question} /></p>
      <div className="flex flex-col gap-1.5" role="group" aria-label="Options">
        {q.options.map((option, i) => (
          <button key={i} type="button" disabled={pick !== null} onClick={() => choose(i)}
            className={cn("rounded-lg border px-3 py-2 text-left transition-colors",
              pick === null ? "border-border hover:bg-accent" : i === q.answer ? "border-primary bg-primary/15" : i === pick ? "border-destructive bg-destructive/10" : "border-border opacity-60")}>
            <InlineText text={option} />
          </button>
        ))}
      </div>
      {pick !== null && (
        <div className="flex flex-col items-start gap-2" role="status">
          <p className={pick === q.answer ? "text-primary" : "text-destructive"}>{pick === q.answer ? "Correct." : "Not quite."} {q.explanation && <InlineText text={q.explanation} />}</p>
          <Button size="sm" onClick={next}>{index + 1 < questions.length ? "Next question" : "See score"}</Button>
        </div>
      )}
    </div>
  );
}
