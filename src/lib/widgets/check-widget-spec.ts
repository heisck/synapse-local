import { autoFixSpec, validateSpec, type Spec } from "@json-render/core";
import type { z } from "zod";
import { WIDGET_FUNCTIONS } from "./widget-functions";
import { BUILT_IN_WIDGET_ACTIONS, WIDGET_ACTIONS, WIDGET_COMPONENTS, WIDGET_PROP_READERS, type WidgetComponentName } from "./widget-catalog";
import { isRecord } from "../is-record";

export const WIDGET_LIMITS = { specChars: 20_000, elements: 80, errorsShown: 6, depth: 32 } as const;

/** True when objects or lists nest deeper than `limit`; it looks no deeper than that, so it can't run out of stack. */
function nestsDeeperThan(value: unknown, limit: number): boolean {
  if (typeof value !== "object" || value === null) return false;
  if (limit === 0) return true;
  return Object.values(value).some((inner) => nestsDeeperThan(inner, limit - 1));
}

type WidgetSpecCheck = { ok: true; spec: Spec; notes: string[] } | { ok: false; error: string };

const EXPRESSION_KEYS = ["$state", "$bindState", "$bindItem", "$item", "$index", "$cond", "$template", "$computed"];
const ACTIONS = new Set<string>([...BUILT_IN_WIDGET_ACTIONS, ...Object.keys(WIDGET_ACTIONS)]);
/** `{ "$state": "/stack" }` and friends are resolved by the renderer at draw time, so their type can't be checked here. */
const isExpression = (value: unknown) => isRecord(value) && Object.keys(value).some((key) => EXPRESSION_KEYS.includes(key));

/**
 * Checks props against the component's schema; returns problems and the unknown props it dropped. Props that pass take
 * the schema's parsed values, so a lossless reading in the schema (a quiz answer given as its option's text) is what
 * gets drawn, not only what passes the check.
 */
function checkProps(key: string, type: WidgetComponentName, props: Record<string, unknown>) {
  const shape = WIDGET_COMPONENTS[type].props as z.ZodObject;
  const read = WIDGET_PROP_READERS[type]?.(props);
  if (read && read !== props) {
    for (const name of Object.keys(props)) delete props[name];
    Object.assign(props, read);
  }
  const expressions = Object.keys(props).filter((name) => isExpression(props[name]));
  const unknown = Object.keys(props).filter((name) => !Object.hasOwn(shape.shape, name));
  const parsed = shape.safeParse(Object.fromEntries(Object.entries(props).filter(([name]) => !expressions.includes(name))), { reportInput: true });
  // "Invalid option: expected one of ..." or a type error doesn't say what was sent; the model and the log both need
  // that. A missing field names the keys its object did have, so a renamed key (`correct` for `answer`) shows.
  const got = (issue: z.core.$ZodIssue) => {
    if (issue.code !== "invalid_value" && issue.code !== "invalid_type") return "";
    if (issue.input !== undefined) return ` (got ${JSON.stringify(issue.input)?.slice(0, 40)})`;
    const parent = issue.path.slice(0, -1).reduce<unknown>((value, step) => (isRecord(value) || Array.isArray(value) ? (value as Record<PropertyKey, unknown>)[step as PropertyKey] : undefined), props);
    return isRecord(parent) ? ` (missing; it has ${Object.keys(parent).join(", ") || "no keys"})` : " (missing)";
  };
  const problems = parsed.success ? [] : parsed.error.issues
    .filter((issue) => !expressions.includes(String(issue.path[0])))
    .map((issue) => `element "${key}" (${type}): ${issue.path.join(".") || "props"}: ${issue.message}${got(issue)}`);
  for (const name of expressions) {
    const fn = (props[name] as Record<string, unknown>).$computed;
    if (fn !== undefined && !Object.hasOwn(WIDGET_FUNCTIONS, String(fn))) problems.push(`element "${key}" (${type}): ${name}: unknown function "${fn}". Use one of ${Object.keys(WIDGET_FUNCTIONS).join(", ")}.`);
  }
  for (const name of unknown) delete props[name];
  if (parsed.success) Object.assign(props, parsed.data);
  return { problems, unknown: unknown.map((name) => `${key}.${name}`) };
}

/** `{"$state": "step"}` means "/step": a lossless fix weak models need (json-render reads only "/" paths). */
function fixStatePaths(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fixStatePaths);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key,
    (key === "$state" || key === "$bindState" || key === "statePath") && typeof inner === "string" && inner && !inner.startsWith("/") ? `/${inner}` : fixStatePaths(inner)]));
}

/** Components that hold or work words and controls; a spec made only of these draws nothing for its controls to change. */
const CONTROLS = new Set(["Button", "Slider", "Switch", "Tabs"]);
const WORDS_AND_CONTROLS = new Set(["Stack", "Row", "Card", "Heading", "Text", "Callout", "Badge", ...CONTROLS]);

const isBinding = (value: unknown) => isRecord(value) && typeof value.$bindState === "string";
const LITERAL_STATE = /\$([A-Za-z_]\w*)(?![\w$])/g;

/**
 * Controls that look alive but do nothing, and state written as plain text: what a weak model writes when it guesses
 * the format. Each comes back as a problem with the right form, so the model fixes it in the same turn.
 */
function deadParts(key: string, element: { type: string; props: Record<string, unknown>; on?: unknown }, stateKeys: Set<string>): string[] {
  const problems: string[] = [];
  const { type, props } = element;
  const on = isRecord(element.on) ? element.on : {};
  if (type === "Button" && !props.disabled && on.press === undefined) problems.push(`element "${key}" (Button) has no on.press, so pressing it does nothing. Add "on": {"press": {"action": "setState", "params": {"statePath": "/step", "value": 1}}} (or pushState, popState, incrementState, tell_tutor).`);
  if (type === "Slider" && !isBinding(props.value)) problems.push(`element "${key}" (Slider): value is fixed, so moving it changes nothing. Use "value": {"$bindState": "/r"} and show /r elsewhere.`);
  if (type === "Switch" && !isBinding(props.checked)) problems.push(`element "${key}" (Switch): checked is fixed, so it changes nothing. Use "checked": {"$bindState": "/on"}.`);
  const literal = [...JSON.stringify(props).matchAll(LITERAL_STATE)].map((match) => match[1]).filter((name) => stateKeys.has(name));
  if (literal.length) {
    const name = literal[0];
    problems.push(`element "${key}" (${type}) shows "$${name}" as plain text. To show state use {"$state": "/${name}"}, or inside text {"$template": "... \${/${name}} ..."}.`);
  }
  return problems;
}

function actionNames(on: unknown): string[] {
  if (!isRecord(on)) return [];
  return Object.values(on).flatMap((binding) => (Array.isArray(binding) ? binding : [binding])).map((binding) => (isRecord(binding) ? String(binding.action) : "?"));
}

/**
 * Turns a model-written spec into one json-render can draw, or one plain error listing every problem (decision 10).
 * Fills in missing `children`/`props`, applies json-render's lossless fixes, then checks structure, types, props and actions.
 */
export function checkWidgetSpec(raw: unknown): WidgetSpecCheck {
  if (!isRecord(raw) || typeof raw.root !== "string" || !isRecord(raw.elements)) {
    return { ok: false, error: 'A ui spec is {"root": "main", "elements": {"main": {"type": "Card", "props": {...}, "children": [...]}}, "state": {...}}.' };
  }
  // Before anything walks it: a 20k-character spec can nest thousands deep, past the call stack of every walk below.
  if (nestsDeeperThan(raw, WIDGET_LIMITS.depth)) return { ok: false, error: `The ui spec nests more than ${WIDGET_LIMITS.depth} levels deep; flatten it.` };
  const size = JSON.stringify(raw).length;
  if (size > WIDGET_LIMITS.specChars) return { ok: false, error: `The ui spec is ${size} characters; keep it under ${WIDGET_LIMITS.specChars} or split it into more boxes.` };
  const entries = Object.entries(raw.elements);
  if (entries.length > WIDGET_LIMITS.elements) return { ok: false, error: `The ui spec has ${entries.length} elements; the most is ${WIDGET_LIMITS.elements}.` };
  if (raw.state !== undefined && !isRecord(raw.state)) return { ok: false, error: "state must be an object, e.g. {\"stack\": [1, 2]}." };

  const problems: string[] = [];
  const elements: Record<string, Spec["elements"][string]> = {};
  for (const [key, value] of entries) {
    if (!isRecord(value) || typeof value.type !== "string") { problems.push(`element "${key}" needs a type, e.g. {"type": "Text", "props": {"text": "..."}}.`); continue; }
    const children = value.children ?? [];
    if (!Array.isArray(children) || children.some((child) => typeof child !== "string")) { problems.push(`element "${key}": children must be a list of element keys.`); continue; }
    const props = isRecord(value.props) ? fixStatePaths(value.props) as Record<string, unknown> : {};
    elements[key] = { ...(fixStatePaths(value) as Record<string, unknown>), type: value.type, props, children } as Spec["elements"][string];
  }
  const fixed = autoFixSpec({ root: raw.root, elements, ...(raw.state ? { state: raw.state } : {}) } as Spec, { lossy: false }).spec;
  problems.push(...validateSpec(fixed).issues.filter((issue) => issue.severity === "error").map((issue) => issue.message));

  const stateKeys = new Set(Object.keys(isRecord(fixed.state) ? fixed.state : {}));
  const unknownProps: string[] = [];
  for (const [key, element] of Object.entries(fixed.elements)) {
    if (!Object.hasOwn(WIDGET_COMPONENTS, element.type)) { problems.push(`element "${key}": unknown type "${element.type}". Use one of ${Object.keys(WIDGET_COMPONENTS).join(", ")}.`); continue; }
    const checked = checkProps(key, element.type as WidgetComponentName, element.props as Record<string, unknown>);
    problems.push(...checked.problems);
    unknownProps.push(...checked.unknown);
    // json-render's `watch` runs actions whenever state changes, including state the model sets with control_element.
    // It can loop on its own path and start a tutor turn nobody asked for, so only `on` (learner input) runs actions.
    if ((element as { watch?: unknown }).watch !== undefined) problems.push(`element "${key}": watch is not supported; run actions from on (e.g. on.press).`);
    problems.push(...deadParts(key, element as { type: string; props: Record<string, unknown>; on?: unknown }, stateKeys));
    for (const action of actionNames((element as { on?: unknown }).on)) {
      if (!ACTIONS.has(action)) problems.push(`element "${key}": unknown action "${action}". Use one of ${[...ACTIONS].join(", ")}.`);
    }
  }
  if (problems.length) {
    const shown = problems.slice(0, WIDGET_LIMITS.errorsShown);
    return { ok: false, error: `The ui spec was not drawn: ${shown.join("; ")}${problems.length > shown.length ? ` (${problems.length - shown.length} more)` : ""}` };
  }
  const notes = unknownProps.length ? [`Ignored unknown props: ${unknownProps.join(", ")}.`] : [];
  const types = new Set(Object.values(fixed.elements).map((element) => element.type));
  if ([...CONTROLS].some((type) => types.has(type)) && ![...types].some((type) => !WORDS_AND_CONTROLS.has(type)))
    notes.push("Its controls only change words: nothing is drawn. Show what they change with an ArrayView, Diagram, Chart, Stat, Steps or Preview.");
  return { ok: true, spec: fixed, notes };
}

/** A shorthand kind (`image`, `chart`, ...) is a one-component spec whose props are the box's data. */
export function shorthandSpec(type: string, props: unknown): unknown {
  return { root: "main", elements: { main: { type, props, children: [] } } };
}
