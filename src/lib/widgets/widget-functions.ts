/**
 * Helpers a ui spec can call with `{"$computed": "count", "args": {"of": {"$state": "/stack"}}}`. json-render's state
 * paths only index lists by number, so `/stack/length` reads nothing; these cover what lessons need.
 */
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
// One number counts as a list of one: models write {"$computed": "min", "args": {"of": {"$state": "/hi"}}} for a number.
const numbers = (value: unknown) => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]).map(Number).filter(Number.isFinite);

export const WIDGET_FUNCTIONS: Record<string, (args: Record<string, unknown>) => unknown> = {
  count: ({ of }) => (typeof of === "string" ? of.length : list(of).length),
  sum: ({ of }) => numbers(of).reduce((total, n) => total + n, 0),
  min: ({ of }) => (numbers(of).length ? Math.min(...numbers(of)) : null),
  max: ({ of }) => (numbers(of).length ? Math.max(...numbers(of)) : null),
  first: ({ of }) => list(of)[0] ?? null,
  last: ({ of }) => list(of).at(-1) ?? null,
  join: ({ of, with: separator }) => list(of).join(typeof separator === "string" ? separator : ", "),
};

export const WIDGET_FUNCTION_HELP = 'Computed values: {"$computed":"count","args":{"of":{"$state":"/stack"}}}; functions count, sum, min, max, first, last, join (args of, with).';
