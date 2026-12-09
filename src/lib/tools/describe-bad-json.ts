/** Where a tool input stops being JSON: the parser's reason, the bytes around that spot, and the whole input. */
export function describeBadJson(input: string): Record<string, unknown> {
  try {
    JSON.parse(input);
    return { bytes: input.length, parses: true, input: input.slice(0, 4000) };
  } catch (error) {
    const reason = (error as Error).message;
    const at = Number(/position (\d+)/.exec(reason)?.[1] ?? input.length);
    return { bytes: input.length, reason, around: input.slice(Math.max(0, at - 80), at + 80), input: input.slice(0, 4000) };
  }
}
