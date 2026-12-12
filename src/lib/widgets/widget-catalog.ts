import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { z } from "zod";
import { checkPublicHttpsUrl, readVideoSource } from "./check-media-url";

const tone = z.enum(["normal", "muted", "info", "success", "warning", "danger"]);
const gap = z.enum(["sm", "md", "lg"]);
const scalar = z.union([z.string().max(200), z.number()]);
/** A URL refined by a check that returns `{ok, error}`, so the model reads exactly what was wrong. */
const checkedUrl = (check: (raw: unknown) => { ok: boolean; error?: string }) =>
  z.string().superRefine((raw, ctx) => {
    const result = check(raw);
    if (!result.ok) ctx.addIssue({ code: "custom", message: result.error ?? "bad URL" });
  });
const webUrl = checkedUrl(checkPublicHttpsUrl);
/** Chart colours: 8 fixed-order slots, validated for both themes; scatter is capped at 3 series (all-pairs rule). */
export const CHART_SERIES_MAX = { default: 8, scatter: 3 } as const;

const chartProps = z.object({
  type: z.enum(["bar", "line", "area", "pie", "scatter"]),
  labels: z.array(scalar).min(1).max(60),
  series: z.array(z.object({ name: z.string().max(60), values: z.array(z.number()).max(60) })).min(1).max(CHART_SERIES_MAX.default),
  xLabel: z.string().max(60).optional(),
  yLabel: z.string().max(60).optional(),
  stacked: z.boolean().optional(),
  // No height: the box sets it (a model-set height drew a small chart in a big box). A sent height is dropped with a note.
}).superRefine((chart, ctx) => {
  chart.series.forEach((series, i) => {
    if (series.values.length !== chart.labels.length) ctx.addIssue({ code: "custom", path: ["series", i, "values"], message: `has ${series.values.length} values but there are ${chart.labels.length} labels; give one value per label` });
  });
  if (chart.type === "pie" && chart.series.length !== 1) ctx.addIssue({ code: "custom", path: ["series"], message: "a pie chart takes exactly one series (one value per label)" });
  if (chart.type === "pie" && chart.labels.length > CHART_SERIES_MAX.default) ctx.addIssue({ code: "custom", path: ["labels"], message: `a pie chart shows at most ${CHART_SERIES_MAX.default} slices; fold the rest into "Other"` });
  if (chart.type === "scatter" && chart.series.length > CHART_SERIES_MAX.scatter) ctx.addIssue({ code: "custom", path: ["series"], message: `a scatter chart shows at most ${CHART_SERIES_MAX.scatter} series` });
  if (chart.type === "scatter" && chart.labels.some((label) => typeof label !== "number")) ctx.addIssue({ code: "custom", path: ["labels"], message: "a scatter chart's labels are the x values, so they must be numbers" });
});

/**
 * Two other chart shapes models send, read into labels and series when those are missing: rows with `xKey` and `yKeys`
 * (or `yKey`), as Recharts takes them, and one list of `values` (its `unit` becomes the y label). Sent 10 and 3 times in
 * the 2026-12-09 evals, each refused and retried. Values are passed as sent, so a wrong type is still refused.
 */
export function readOtherChartShapes(raw: Record<string, unknown>): Record<string, unknown> {
  const props = readChartNamesFromOtherLibraries(raw);
  if (props.series !== undefined) return props;
  const { data, xKey, yKeys, yKey, ...rest } = props;
  const keys = Array.isArray(yKeys) ? yKeys : typeof yKey === "string" ? [yKey] : null;
  const rows = Array.isArray(data) && data.every((row) => Boolean(row) && typeof row === "object" && !Array.isArray(row)) ? (data as Record<string, unknown>[]) : null;
  if (props.labels === undefined && rows && typeof xKey === "string" && keys?.length && keys.every((key) => typeof key === "string")) {
    return { ...rest, labels: rows.map((row) => row[xKey]), series: keys.map((key: string) => ({ name: key, values: rows.map((row) => row[key]) })) };
  }
  // `data: [{label, value}]`, one row per bar (Sonnet, 2026-12-10).
  const pairs = rows && props.labels === undefined && xKey === undefined ? rows.map(readLabelValueRow) : null;
  if (pairs?.length && pairs.every(Boolean)) {
    return { ...rest, labels: pairs.map((pair) => pair!.label), series: [{ name: typeof rest.yLabel === "string" ? rest.yLabel : "value", values: pairs.map((pair) => pair!.value) }] };
  }
  if (Array.isArray(props.labels) && Array.isArray(props.values)) {
    const { values, unit, ...others } = props;
    const named = typeof unit === "string" && unit.trim() ? unit.trim() : null;
    return { ...others, series: [{ name: named ?? (typeof others.yLabel === "string" ? others.yLabel : "value"), values }], ...(named && others.yLabel === undefined ? { yLabel: named } : {}) };
  }
  return props;
}

const CHART_TYPES = new Set(["bar", "line", "area", "pie", "scatter"]);

/**
 * Names other chart libraries use, read as ours: `kind` for `type`, Chart.js `datasets: [{label, data}]` for series,
 * `series: [{name, data}]` (ECharts, Highcharts) for values. Each was refused and retried in a lesson (2026-12-09/10);
 * a chart with no type at all is a bar chart, the plainest.
 */
function readChartNamesFromOtherLibraries(props: Record<string, unknown>): Record<string, unknown> {
  let read = props;
  if (read.type === undefined && typeof read.kind === "string" && CHART_TYPES.has(read.kind)) {
    const { kind, ...rest } = read;
    read = { ...rest, type: kind };
  }
  if (read.series === undefined && Array.isArray(read.datasets)) {
    const { datasets, ...rest } = read;
    read = { ...rest, series: datasets.map((set) => (isPlainObject(set) ? { name: set.label ?? set.name ?? "value", values: set.data ?? set.values } : set)) };
  }
  if (Array.isArray(read.series) && read.series.some((one) => isPlainObject(one) && one.values === undefined && Array.isArray(one.data))) {
    read = { ...read, series: read.series.map((one) => (isPlainObject(one) && one.values === undefined && Array.isArray(one.data) ? (({ data, ...kept }) => ({ ...kept, values: data }))(one) : one)) };
  }
  if (read.type === undefined && read.kind === undefined && (read.series !== undefined || read.values !== undefined || read.data !== undefined)) read = { ...read, type: "bar" };
  return read;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readLabelValueRow(row: Record<string, unknown>): { label: unknown; value: unknown } | null {
  const label = row.label ?? row.name ?? row.x ?? row.category;
  const value = row.value ?? row.y ?? row.count;
  return label !== undefined && value !== undefined ? { label, value } : null;
}

/**
 * Diagram edges sent as pairs (`["a", "b"]` or `["a", "b", "label"]`) and nodes sent as bare names, read as the
 * objects the schema takes (Sonnet sent pairs in the owner's 2026-12-10 lesson and was refused three times).
 */
export function readOtherDiagramShapes(props: Record<string, unknown>): Record<string, unknown> {
  let read = props;
  if (Array.isArray(read.nodes) && read.nodes.some((node) => typeof node === "string")) {
    read = { ...read, nodes: read.nodes.map((node) => (typeof node === "string" ? { id: node, label: node } : node)) };
  }
  if (Array.isArray(read.edges) && read.edges.some((edge) => Array.isArray(edge))) {
    read = {
      ...read,
      edges: read.edges.map((edge) => (Array.isArray(edge) && (edge.length === 2 || edge.length === 3) && edge.every((part) => typeof part === "string")
        ? { from: edge[0], to: edge[1], ...(edge[2] ? { label: edge[2] } : {}) }
        : edge)),
    };
  }
  return read;
}

/** Components whose props can arrive in another known shape, and how to read it; used before the schema check. */
export const WIDGET_PROP_READERS: Partial<Record<string, (props: Record<string, unknown>) => Record<string, unknown>>> = { Chart: readOtherChartShapes, Diagram: readOtherDiagramShapes };

/** One value or a list: models naturally write {"/highlight": 2} as well as [2, 3]. Components read it with asList. */
const oneOrMany = <T extends z.ZodType>(item: T, max: number) => z.union([item, z.array(item).max(max)]);
export const asList = <T,>(value: T | T[] | undefined): T[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

const diagramProps = z.object({
  nodes: z.array(z.object({ id: z.string().max(40), label: z.string().max(80).optional() })).min(1).max(40),
  edges: z.array(z.object({ from: z.string().max(40), to: z.string().max(40), label: z.string().max(40).optional() })).max(80).optional(),
  direction: z.enum(["down", "right"]).optional(),
  directed: z.boolean().optional(),
  highlight: oneOrMany(z.string().max(40), 40).optional(),
  // No height, as for charts: the diagram fills its box.
}).superRefine((diagram, ctx) => {
  const ids = new Set<string>();
  diagram.nodes.forEach((node, i) => {
    if (ids.has(node.id)) ctx.addIssue({ code: "custom", path: ["nodes", i, "id"], message: `"${node.id}" is used twice; node ids must be unique` });
    ids.add(node.id);
  });
  (diagram.edges ?? []).forEach((edge, i) => {
    for (const end of ["from", "to"] as const) if (!ids.has(edge[end])) ctx.addIssue({ code: "custom", path: ["edges", i, end], message: `no node "${edge[end]}"` });
  });
});

/**
 * Other names models give the answer. Haiku sent `answerIndex` in 2 of 31 quiz runs on 2026-12-09, though the catalogue
 * line says `answer`; each was refused and cost a retry. Read only when `answer` is missing and exactly one is present.
 */
export const QUIZ_ANSWER_ALIASES = ["answerIndex", "answer_index", "correctIndex", "correct_index", "correctAnswer", "correct_answer", "correct"] as const;

const readQuizAnswerAlias = (question: Record<string, unknown>) => {
  if (Object.hasOwn(question, "answer")) return question;
  const named = QUIZ_ANSWER_ALIASES.filter((key) => Object.hasOwn(question, key));
  return named.length === 1 ? { ...question, answer: question[named[0]] } : question;
};

/**
 * Models often name the right option instead of giving its index (2026-12-09 eval log: "expected number, received
 * string", then a retry). The option's own text, a digit string, or a lone letter when no option is that letter, all
 * name one option without doubt, so they become its index. A digit that is one option's text and another option's
 * index is left alone. Anything else gets an error that says what answer is.
 */
const readQuizAnswer = (sent: unknown) => {
  if (!sent || typeof sent !== "object") return sent;
  const question = readQuizAnswerAlias(sent as Record<string, unknown>);
  const { answer, options } = question as { answer?: unknown; options?: unknown };
  if (typeof answer !== "string" || !Array.isArray(options)) return question;
  const said = answer.trim().toLowerCase();
  const byText = options.findIndex((option) => typeof option === "string" && option.trim().toLowerCase() === said);
  const digit = /^\d+$/.test(said) ? Number(said) : -1;
  if (byText >= 0 && digit >= 0 && digit < options.length && digit !== byText) return question;
  const index = byText >= 0 ? byText : digit >= 0 ? digit : /^[a-f]$/.test(said) ? said.charCodeAt(0) - 97 : -1;
  return index >= 0 ? { ...question, answer: index } : question;
};

const quizProps = z.object({
  title: z.string().max(120).optional(),
  questions: z.array(z.preprocess(readQuizAnswer, z.object({
    question: z.string().max(500),
    options: z.array(z.string().max(200)).min(2).max(6),
    answer: z.number({ error: "is the 0-based index of the right option, a number: 0 for the first" }).int(),
    explanation: z.string().max(600).optional(),
  }))).min(1).max(15),
}).superRefine((quiz, ctx) => {
  quiz.questions.forEach((q, i) => {
    if (q.answer < 0 || q.answer >= q.options.length) ctx.addIssue({ code: "custom", path: ["questions", i, "answer"], message: `is the 0-based index of the right option, so 0 to ${q.options.length - 1}` });
  });
});

/**
 * Every component a `ui` box may use. Props are checked with these schemas before anything is drawn (decision 10);
 * the descriptions are what the model reads. Props whose value is a `{ "$state": ... }`-style expression skip the check.
 */
export const WIDGET_COMPONENTS = {
  Stack: { props: z.object({ gap: gap.optional(), align: z.enum(["start", "center", "end", "stretch"]).optional() }), description: "Children top to bottom." },
  Row: { props: z.object({ gap: gap.optional(), align: z.enum(["start", "center", "end", "stretch"]).optional(), wrap: z.boolean().optional() }), description: "Children side by side." },
  Card: { props: z.object({ title: z.string().max(120).optional() }), description: "A bordered group with an optional title." },
  Heading: { props: z.object({ text: z.string().max(200), level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional() }), description: "A heading." },
  Text: { props: z.object({ text: scalar, tone: tone.optional() }), description: "A paragraph; $inline maths$ and **bold** work." },
  Math: { props: z.object({ tex: z.string().max(2000) }), description: "Display maths in LaTeX." },
  Callout: { props: z.object({ text: z.string().max(1000), title: z.string().max(120).optional(), tone: tone.optional() }), description: "A highlighted note, tip or warning." },
  Badge: { props: z.object({ text: scalar, tone: tone.optional() }), description: "A small label." },
  Stat: { props: z.object({ label: z.string().max(80), value: scalar, tone: tone.optional() }), description: "A big number or value with a label, e.g. stack size." },
  Table: { props: z.object({ columns: z.array(z.string().max(80)).min(1).max(12), rows: z.array(z.array(scalar).max(12)).max(100) }), description: "A data table." },
  Button: { props: z.object({ label: z.string().max(60), variant: z.enum(["primary", "secondary", "outline", "ghost"]).optional(), disabled: z.boolean().optional() }), description: "Emits press; bind it with on.press." },
  Slider: { props: z.object({ value: z.number(), min: z.number(), max: z.number(), step: z.number().positive().optional(), label: z.string().max(80).optional() }), description: "A number slider; bind value with $bindState." },
  Switch: { props: z.object({ checked: z.boolean(), label: z.string().max(80) }), description: "On/off; bind checked with $bindState." },
  Tabs: { props: z.object({ labels: z.array(z.string().max(40)).min(1).max(8), value: z.string().max(40).optional() }), description: "One child per label; shows the selected child. Bind value with $bindState to know the tab." },
  Progress: { props: z.object({ value: z.number(), max: z.number().positive().optional(), label: z.string().max(80).optional() }), description: "A progress bar." },
  ArrayView: {
    props: z.object({
      items: z.array(scalar).max(60),
      layout: z.enum(["row", "stack"]).optional(),
      highlight: oneOrMany(z.number().int(), 60).optional(),
      pointers: z.array(z.object({ index: z.number().int(), label: z.string().max(20) })).max(8).optional(),
      label: z.string().max(80).optional(),
    }),
    description: "Values in cells: an array (layout row) or a stack (layout stack: last item drawn on top). highlight is an index or a list of them; pointers label indexes (-1 is the last), e.g. top or mid.",
  },
  Steps: { props: z.object({ steps: z.array(z.string().max(300)).min(1).max(20), current: z.number().int().optional() }), description: "Numbered steps; current (0-based) is highlighted." },
  Code: {
    props: z.object({ code: z.string().max(6000), language: z.string().max(20).optional(), title: z.string().max(80).optional() }),
    description: "Code with syntax colours (html, css, js, python, c, java, sql, bash...). In a lab, make code a $template so it shows the live value, e.g. {\"$template\": \"td { padding: ${/pad}px; }\"}.",
  },
  Preview: {
    props: z.object({ html: z.string().max(8000), css: z.string().max(8000).optional(), height: z.number().int().min(40).max(800).optional() }),
    description: "HTML and CSS drawn like a real browser page (white page, no scripts): the result of the code beside it. Make css a $template bound to a Slider or Switch for a live lab.",
  },
  Image: {
    props: z.object({
      url: webUrl, alt: z.string().max(300), caption: z.string().max(300).optional(), credit: z.string().max(120).optional(), source: webUrl.optional(), fit: z.enum(["contain", "cover"]).optional(),
      marks: z.array(z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), label: z.string().min(1).max(60) })).max(12).optional(),
      highlight: z.number().int().min(0).optional(),
    }),
    description: "A real picture from the web (https). Prefer upload.wikimedia.org files; source is the page it came from, credit its author or site. marks pins numbered parts on the picture with a key under it: x and y are percent of the picture from its top-left, only where you saw that part in the picture. highlight is the 0-based mark being talked about; bind it to $state and move it with control_element to point at one part after another.",
  },
  Video: {
    props: z.object({ url: checkedUrl(readVideoSource), title: z.string().max(200).optional(), caption: z.string().max(300).optional(), start: z.number().int().min(0).optional() }),
    description: "A YouTube link or a direct https .mp4/.webm file; start in seconds. Use a link from your search, preferably an educational channel (Khan Academy, CrashCourse, 3Blue1Brown, TED-Ed): music videos often refuse to play outside YouTube.",
  },
  Chart: { props: chartProps, description: "A chart: one value per label in every series; pie takes one series, scatter needs numeric labels (x)." },
  Diagram: { props: diagramProps, description: "A graph or tree, laid out for you to fill its box (leave direction unset unless it must read top-down or left-right); highlight lists node ids, e.g. visited nodes in BFS." },
  Quiz: { props: quizProps, description: "Multiple-choice questions one at a time, with instant feedback and a score; answer is the 0-based right option. You hear the result when the learner finishes." },
} as const;

export const WIDGET_ACTIONS = {
  popState: { description: "{statePath}: remove the last item of a list (stack pop)." },
  shiftState: { description: "{statePath}: remove the first item of a list (queue dequeue)." },
  incrementState: { description: "{statePath, by?}: add by (default 1) to a number." },
  tell_tutor: { description: "{message}: tell you, the tutor, what the learner did; you then reply out loud." },
} as const;

/** json-render's own actions, handled by its ActionProvider. */
export const BUILT_IN_WIDGET_ACTIONS = ["setState", "pushState", "removeState", "validateForm"] as const;

export const widgetCatalog = defineCatalog(schema, { components: WIDGET_COMPONENTS, actions: WIDGET_ACTIONS });

export type WidgetComponentName = keyof typeof WIDGET_COMPONENTS;

/** `label: string, variant?: primary|secondary`: a compact prop list from the zod schema, for the model. */
function describeProps(props: z.ZodObject): string {
  const json = z.toJSONSchema(props) as { properties?: Record<string, Record<string, unknown>>; required?: string[] };
  const typeOf = (s: Record<string, unknown>): string => {
    if (Array.isArray(s.enum)) return s.enum.join("|");
    if ("const" in s) return JSON.stringify(s.const);
    if (Array.isArray(s.anyOf)) return [...new Set((s.anyOf as Record<string, unknown>[]).map(typeOf))].join("|");
    if (s.type === "array") {
      const item = typeOf((s.items ?? {}) as Record<string, unknown>);
      return `${item.includes("|") ? `(${item})` : item}[]`;
    }
    if (s.type === "object" && s.properties) return `{${Object.keys(s.properties).join(",")}}`;
    return String(s.type ?? "any");
  };
  return Object.entries(json.properties ?? {}).map(([name, s]) => `${name}${json.required?.includes(name) ? "" : "?"}: ${typeOf(s)}`).join(", ");
}

/** One line per component, read by the model in the put_elements description. */
export function describeWidgetCatalog(): string {
  return Object.entries(WIDGET_COMPONENTS).map(([name, { props, description }]) => `${name}(${describeProps(props)}) ${description}`).join("\n");
}
