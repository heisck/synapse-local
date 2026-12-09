/** The types and keys of a tool call's arguments, two levels deep, with no content: why a call was refused, safely logged. */
export function describeArgShape(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return depth >= 2 ? `array(${value.length})` : value.slice(0, 3).map((item) => describeArgShape(item, depth + 1));
  if (value && typeof value === "object") return depth >= 2 ? `object(${Object.keys(value).slice(0, 12).join(",")})` : Object.fromEntries(Object.entries(value).slice(0, 12).map(([key, item]) => [key, describeArgShape(item, depth + 1)]));
  if (typeof value === "string") return `string(${value.length})`;
  return value === null ? "null" : typeof value;
}
