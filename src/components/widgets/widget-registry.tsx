"use client";

import { Children, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowUp } from "lucide-react";
import { defineRegistry, useBoundProp, type Components } from "@json-render/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EquationBlock, InlineText } from "@/components/workspace/teaching-blocks";
import { ChartWidget, DiagramWidget, ImageWidget, QuizWidget, VideoWidget } from "@/components/widgets/media-and-data-widgets";
import { HighlightedCode } from "@/components/widgets/highlighted-code";
import { PagePreview } from "@/components/widgets/page-preview";
import { WidgetErrorBoundary, WidgetErrorNote } from "@/components/widgets/widget-error-boundary";
import { asList, widgetCatalog, WIDGET_COMPONENTS } from "@/lib/widgets/widget-catalog";
import { cn } from "@/lib/utils";
import { arrowTurn, nextItemAfter, pointArrowsIn, unturnedRect } from "@/lib/widgets/point-arrows-at-next-item";

type Tone = "normal" | "muted" | "info" | "success" | "warning" | "danger";
const TONE_TEXT: Record<Tone, string> = {
  normal: "text-foreground", muted: "text-muted-foreground", info: "text-sky-600 dark:text-sky-400",
  success: "text-primary", warning: "text-amber-600 dark:text-amber-400", danger: "text-destructive",
};
const TONE_SURFACE: Record<Tone, string> = {
  normal: "border-border bg-muted/40", muted: "border-border bg-muted/40", info: "border-sky-500/40 bg-sky-500/10",
  success: "border-primary/40 bg-primary/10", warning: "border-amber-500/40 bg-amber-500/10", danger: "border-destructive/40 bg-destructive/10",
};
const GAP = { sm: "gap-1.5", md: "gap-3", lg: "gap-5" } as const;
const ALIGN = { start: "items-start", center: "items-center", end: "items-end", stretch: "items-stretch" } as const;

/** A bound prop when the spec binds one (`$bindState`), otherwise local state seeded from the prop. */
function useBoundOrLocal<T>(value: T | undefined, binding: string | undefined, fallback: T): [T, (next: T) => void] {
  const [bound, setBound] = useBoundProp<T>(value, binding);
  const [local, setLocal] = useState<T>(value ?? fallback);
  return binding ? [bound ?? fallback, setBound] : [local, setLocal];
}

const text = (value: string | number) => <InlineText text={String(value)} />;

/** Why resolved props don't fit the catalogue, or null. Values from state skip the spec check, so they are checked here. */
function propsProblem(type: string, props: unknown): string | null {
  const schema = WIDGET_COMPONENTS[type as keyof typeof WIDGET_COMPONENTS]?.props;
  const checked = schema?.safeParse(props);
  if (!checked || checked.success) return null;
  return checked.error.issues.slice(0, 2).map((issue) => `${issue.path.join(".") || "props"}: ${issue.message}`).join("; ");
}

/**
 * Each component checks its resolved props and sits in its own error boundary: json-render's built-in one only logs
 * and draws nothing, so the model would never hear that a part of its widget broke.
 */
function guardEach<T extends object>(components: T): T {
  return Object.fromEntries(Object.entries(components).map(([type, Draw]: [string, ComponentType<{ props?: unknown }>]) => {
    const Guarded = (props: { props?: unknown }) => {
      // A value from state that resolves to nothing (state not set yet, min of an empty list) means "not given":
      // an optional prop is simply left out, and a required one is still reported below.
      const given = props.props && typeof props.props === "object"
        ? Object.fromEntries(Object.entries(props.props).filter(([, value]) => value !== null && value !== undefined)) : props.props;
      const problem = propsProblem(type, given);
      if (problem) return <WidgetErrorNote cause={`${type} got a bad value: ${problem}`.slice(0, 300)} />;
      return <WidgetErrorBoundary label={type} resetKey={JSON.stringify(given) ?? ""}><Draw {...props} props={given} /></WidgetErrorBoundary>;
    };
    Guarded.displayName = `Guarded${type}`;
    return [type, Guarded];
  })) as T;
}

/**
 * A row whose arrows point at the next item: Haiku draws a flow as cards with a "→" heading between them, and on a
 * narrow box the next card wraps below (owner, 2026-12-12). Re-points after each render and when the row resizes.
 */
function WidgetRow({ className, children }: { className: string; children?: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const point = () => pointArrowsIn(el, arrowTurn, nextItemAfter, unturnedRect);
    point();
    // Without ResizeObserver (jsdom) the arrows keep this render's turn; the row itself must still draw.
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(point);
    watch.observe(el);
    return () => watch.disconnect();
  });
  return <div ref={row} className={className}>{children}</div>;
}

/** The catalogue's components (decision 10), drawn with the app's shadcn primitives and theme. */
export const { registry: widgetRegistry } = defineRegistry(widgetCatalog, {
  components: guardEach<Components<typeof widgetCatalog>>({
    Stack: ({ props, children }) => <div className={cn("flex flex-col", GAP[props.gap ?? "md"], ALIGN[props.align ?? "stretch"])}>{children}</div>,
    // Cards in a row share its width, from 12rem each, and wrap below that: content-wide cards huddled at one side of a
    // full-screen box and left most of it empty (phase 7 r11 eval). Badges and text in a row keep their own size.
    Row: ({ props, children }) => <WidgetRow className={cn("flex", GAP[props.gap ?? "md"], ALIGN[props.align ?? "center"], props.wrap !== false && "flex-wrap", "[&>section]:grow [&>section]:basis-48")}>{children}</WidgetRow>,
    Card: ({ props, children }) => (
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-3">
        {props.title && <h4 className="text-sm font-semibold">{props.title}</h4>}
        {children}
      </section>
    ),
    Heading: ({ props }) => {
      const Tag = (`h${props.level ?? 2}`) as "h1" | "h2" | "h3";
      return <Tag className={cn("font-semibold tracking-tight", { 1: "text-2xl", 2: "text-lg", 3: "text-base" }[props.level ?? 2])}>{props.text}</Tag>;
    },
    Text: ({ props }) => <p className={cn("text-sm leading-relaxed", TONE_TEXT[props.tone ?? "normal"])}>{text(props.text)}</p>,
    Math: ({ props }) => <EquationBlock formula={props.tex} />,
    Callout: ({ props }) => (
      <div className={cn("rounded-lg border px-3 py-2 text-sm", TONE_SURFACE[props.tone ?? "info"])}>
        {props.title && <p className="font-semibold">{props.title}</p>}
        <p className="leading-relaxed">{text(props.text)}</p>
      </div>
    ),
    Badge: ({ props }) => <Badge variant={props.tone === "danger" ? "destructive" : props.tone === "muted" ? "outline" : "secondary"}>{props.text}</Badge>,
    Stat: ({ props }) => (
      <div className="flex w-fit min-w-28 flex-col self-start rounded-lg border border-border px-3 py-2">
        <span className="text-[11px] uppercase tracking-wider text-muted-foreground">{props.label}</span>
        <span className={cn("text-2xl font-semibold tabular-nums", TONE_TEXT[props.tone ?? "normal"])}>{props.value}</span>
      </div>
    ),
    Table: ({ props }) => (
      <div className="overflow-auto">
        <table className="w-full border-collapse text-sm">
          <thead><tr>{props.columns.map((column, i) => <th key={i} scope="col" className="border-b border-border p-2 text-left font-semibold">{column}</th>)}</tr></thead>
          <tbody>{props.rows.map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i} className="border-b border-border/60 p-2">{text(cell)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    ),
    Button: ({ props, emit }) => (
      <Button size="sm" className="self-start" variant={props.variant === "primary" || !props.variant ? "default" : props.variant} disabled={props.disabled} onClick={() => emit("press")}>{props.label}</Button>
    ),
    Slider: ({ props, bindings }) => {
      const [value, setValue] = useBoundOrLocal(props.value, bindings?.value, props.min);
      return (
        <label className="flex flex-col gap-2 text-sm">
          <span className="flex justify-between"><span>{props.label}</span><span className="tabular-nums text-muted-foreground">{value}</span></span>
          <Slider value={[value]} min={props.min} max={props.max} step={props.step ?? 1} onValueChange={([next]) => setValue(next)} aria-label={props.label ?? "value"} />
        </label>
      );
    },
    Switch: ({ props, bindings }) => {
      const [checked, setChecked] = useBoundOrLocal(props.checked, bindings?.checked, false);
      return <label className="flex items-center gap-2 text-sm"><Switch checked={checked} onCheckedChange={setChecked} />{props.label}</label>;
    },
    Tabs: ({ props, bindings, children }) => {
      const [value, setValue] = useBoundOrLocal(props.value, bindings?.value, props.labels[0]);
      const index = Math.max(0, props.labels.indexOf(value));
      return (
        <Tabs value={props.labels[index]} onValueChange={setValue} className="flex flex-col gap-3">
          <TabsList>{props.labels.map((label) => <TabsTrigger key={label} value={label}>{label}</TabsTrigger>)}</TabsList>
          {Children.toArray(children)[index] as ReactNode}
        </Tabs>
      );
    },
    Progress: ({ props }) => (
      <div className="flex flex-col gap-1.5 text-sm">
        {props.label && <span>{props.label}</span>}
        <Progress value={(Math.min(props.value, props.max ?? 100) / (props.max ?? 100)) * 100} />
      </div>
    ),
    ArrayView: ({ props }) => {
      const stack = props.layout === "stack";
      // A stack always has a top: shown unless the spec chose its own pointers.
      const pointers = props.pointers ?? (stack && props.items.length ? [{ index: -1, label: "top" }] : []);
      const marksAt = (i: number) => pointers.filter((pointer) => pointer.index === i || (pointer.index < 0 && pointer.index + props.items.length === i)).map((m) => m.label).join(", ");
      const cell = (item: string | number | boolean, i: number) => {
        const hot = asList(props.highlight).includes(i);
        const marks = marksAt(i);
        return (
          <motion.div key={i} layout initial={{ opacity: 0, y: stack ? -24 : 0, scale: 0.92 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: stack ? -24 : 0, scale: 0.92 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }} className={cn("relative", !stack && "flex flex-col items-center gap-1")} data-index={i}>
            <div className={cn("flex items-center justify-center rounded-lg border font-semibold tabular-nums transition-colors",
              stack ? "h-12 w-full text-lg" : "h-12 min-w-12 px-3 text-lg",
              hot || (stack && marks) ? "border-primary bg-primary text-primary-foreground shadow-sm" : "border-border bg-muted/60")}>
              {String(item)}
            </div>
            {stack && marks && <span className="absolute left-full top-1/2 ml-3 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-primary"><ArrowLeft className="size-4" />{marks}</span>}
            {!stack && <span className="text-[11px] tabular-nums text-muted-foreground">{i}</span>}
            {!stack && marks && <span className="flex flex-col items-center text-xs font-medium text-primary"><ArrowUp className="size-3.5" />{marks}</span>}
          </motion.div>
        );
      };
      return (
        <figure className="flex flex-col items-center gap-2 py-1" data-array-view="">
          {stack ? (
            <>
              <div className="flex min-h-24 w-56 max-w-full flex-col-reverse gap-2 rounded-b-xl border-x-4 border-b-4 border-muted-foreground/40 px-2.5 pb-2.5 pt-8">
                <AnimatePresence initial={false}>{props.items.map(cell)}</AnimatePresence>
                {props.items.length === 0 && <span className="py-3 text-center text-sm text-muted-foreground">empty</span>}
              </div>
              <span className="text-sm text-muted-foreground">bottom</span>
            </>
          ) : (
            <div className="flex flex-wrap items-start justify-center gap-1.5">
              <AnimatePresence initial={false}>{props.items.map(cell)}</AnimatePresence>
              {props.items.length === 0 && <span className="text-sm text-muted-foreground">empty</span>}
            </div>
          )}
          {props.label && <figcaption className="text-xs text-muted-foreground">{props.label}</figcaption>}
        </figure>
      );
    },
    Steps: ({ props }) => (
      <ol className="flex flex-col gap-1.5 text-sm">
        {props.steps.map((step, i) => (
          <li key={i} className={cn("flex gap-2 rounded-md px-2 py-1.5", i === props.current ? "bg-primary/15 font-medium" : i < (props.current ?? -1) ? "text-muted-foreground" : "")}>
            <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px]", i === props.current ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{i + 1}</span>
            <span><InlineText text={step} /></span>
          </li>
        ))}
      </ol>
    ),
    Code: ({ props }) => <HighlightedCode code={props.code} language={props.language} title={props.title} />,
    Preview: ({ props }) => <PagePreview html={props.html} css={props.css} height={props.height} />,
    Image: ({ props }) => <ImageWidget {...props} />,
    Video: ({ props }) => <VideoWidget {...props} />,
    Chart: ({ props }) => <ChartWidget {...props} />,
    Diagram: ({ props }) => <DiagramWidget {...props} />,
    Quiz: ({ props }) => <QuizWidget {...props} />,
  }),
  actions: {
    // Handled by the box's own handlers (createWidgetActionHandlers), which see its store.
    popState: async () => {}, shiftState: async () => {}, incrementState: async () => {}, tell_tutor: async () => {},
  },
});
