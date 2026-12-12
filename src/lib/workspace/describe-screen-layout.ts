/**
 * The screen after a change, in words the model can act on (decision 17). Raw rectangles made the model do the maths,
 * and it rarely did: a box cut off at the smallest text size or a quiz squeezed to 200×90 px went unnoticed.
 */

/** Smaller than this, a box can't be read or used: about two short lines of text and a button. */
export const SMALLEST_USEFUL_BOX = { width: 220, height: 130 } as const;
/** Content drawn this large or larger is already as big as fitting goes (the limit is 2×). */
const ENLARGED_SCALE = 1.9;
/** Content filling less than this share of its box's height, even enlarged, leaves the box looking empty. */
const EMPTY_LOOKING_FILL = 0.5;

export type ScreenLayout = {
  verdict: "fine" | "fix";
  board?: string;
  /** Where the card showing the spoken words sits, and its size. */
  caption?: string;
  boxes: string[];
  problems: string[];
  advice: string[];
};

type MeasuredBox = {
  id: string; kind?: string; width: number; height: number; coverage: number; overflowing: boolean; waiting: boolean;
  fitScale?: number; contentFill?: number; errors: string[]; brokenValues: string[]; commands: string[];
};
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const px = (width: number, height: number) => `${Math.round(width)}×${Math.round(height)} px`;
/** The card hiding this share of a box's drawing or more is a problem to fix, less is advice. */
const CAPTION_HIDES_PROBLEM = 0.25;
/** Hiding less than this is not worth a word. */
const CAPTION_HIDES_NOTED = 0.1;

/** The reply card's place and what it hides (`measureCaption`), as words. */
function readCaption(value: unknown): { where: string; hides: { id: string; share: number }[]; covers: { id: string; control: string }[] } | undefined {
  const caption = record(value);
  const width = num(caption.width), height = num(caption.height);
  if (typeof caption.spot !== "string" || !width || !height) return undefined;
  const hides = (Array.isArray(caption.hides) ? caption.hides : []).map(record)
    .filter((hidden) => typeof hidden.id === "string" && num(hidden.share) !== undefined)
    .map((hidden) => ({ id: hidden.id as string, share: hidden.share as number }));
  const covers = (Array.isArray(caption.covers) ? caption.covers : []).map(record)
    .filter((covered) => typeof covered.id === "string" && typeof covered.control === "string")
    .map((covered) => ({ id: covered.id as string, control: covered.control as string }));
  return { where: `${caption.spot.replace("-", " ").replace("centre", "middle")}, ${px(width, height)}`, hides, covers };
}

function shapeOf(width: number, height: number) {
  const ratio = width / height;
  return ratio >= 1.3 ? `wide, ${ratio.toFixed(1)}:1` : ratio <= 0.8 ? `tall, 1:${(1 / ratio).toFixed(1)}` : "about square";
}

function readBoxes(canvas: Record<string, unknown>): MeasuredBox[] {
  return (Array.isArray(canvas.elements) ? canvas.elements : []).map(record).filter((box) => typeof box.id === "string").map((box) => {
    const bounds = record(box.bounds);
    const widget = record(box.widget);
    return {
      id: box.id as string, kind: typeof box.kind === "string" ? box.kind : undefined,
      width: num(bounds.width) ?? 0, height: num(bounds.height) ?? 0, coverage: num(box.coverage) ?? 1,
      overflowing: box.overflowing === true, waiting: box.waiting === true, fitScale: num(box.fitScale), contentFill: num(box.contentFill),
      errors: strings(widget.errors), brokenValues: strings(widget.brokenValues), commands: strings(widget.commands),
    };
  });
}

/** `canvas` is the browser's measurement (`measureWorkspaceScene().canvas`), which arrives as untyped JSON. */
export function describeScreenLayout(canvas: unknown): ScreenLayout {
  const measured = record(canvas);
  const boxes = readBoxes(measured);
  const board = record(measured.board);
  const boardWidth = num(board.width), boardHeight = num(board.height);
  const problems: string[] = [], advice: string[] = [];

  for (const box of boxes) {
    for (const error of box.errors.slice(0, 3)) problems.push(`${box.id} is broken: ${error}. Fix it now.`);
    if (box.brokenValues.length) problems.push(`${box.id} shows ${box.brokenValues.join("; ")}. Unless that is meant, a value is missing or wrong: compute what is shown from the state and fix it.`);
    if (box.coverage < 0.99) problems.push(`${box.id} is partly off the screen (${Math.round(box.coverage * 100)}% shows): hide older boxes or use fewer rows.`);
    if (box.overflowing) problems.push(`${box.id} is cut off: its content does not fit ${px(box.width, box.height)} even at the smallest text, so the learner must scroll inside it. Give it more columns or rows, hide a box beside it, or split it.`);
    if (box.width && box.height && (box.width < SMALLEST_USEFUL_BOX.width || box.height < SMALLEST_USEFUL_BOX.height))
      problems.push(`${box.id} is only ${px(box.width, box.height)}, too small to read: hide older boxes or give it more space.`);
    if (!box.overflowing && box.fitScale !== undefined && box.fitScale >= ENLARGED_SCALE && box.contentFill !== undefined && box.contentFill < EMPTY_LOOKING_FILL)
      advice.push(`${box.id} looks mostly empty: its content fills ${Math.round(box.contentFill * 100)}% of its height even drawn at ${box.fitScale}×. Show more in it (a picture, a worked example) or give its space to another box.`);
  }
  const overlaps = Array.isArray(measured.overlaps) ? measured.overlaps.filter(Array.isArray) : [];
  for (const [a, b] of overlaps.slice(0, 5)) problems.push(`${String(a)} and ${String(b)} overlap.`);
  const caption = readCaption(measured.caption);
  for (const hidden of caption?.hides ?? []) {
    if (hidden.share < CAPTION_HIDES_NOTED) continue;
    // Boxes grow into empty cells, so "leave a corner" cannot be done (Astra review): name what frees room instead.
    const words = `The card showing your spoken words (${caption!.where}) hides ${Math.round(hidden.share * 100)}% of what ${hidden.id} draws: no clear spot was left for it. Hide a box the learner is done with, hide the page if you are not teaching from it, or put less in ${hidden.id}, so the card finds clear space.`;
    (hidden.share >= CAPTION_HIDES_PROBLEM ? problems : advice).push(words);
  }
  for (const covered of caption?.covers ?? [])
    problems.push(`The card showing your spoken words (${caption!.where}) covers "${covered.control}" in ${covered.id}, so the learner cannot press it. Don't ask them to until it is clear: hide a box or the page so the card moves.`);
  if (boxes.length > 4) advice.push(`${boxes.length} boxes share the screen: hide the ones the learner is done with so the current idea gets the space.`);

  return {
    verdict: problems.length ? "fix" : "fine",
    ...(boardWidth && boardHeight ? { board: `${px(boardWidth, boardHeight)} (${shapeOf(boardWidth, boardHeight)})` } : {}),
    ...(caption ? { caption: caption.where } : {}),
    // control_element takes only a command the widget registered; without this list the model guessed names.
    boxes: boxes.map((box) => `${box.id}${box.kind ? ` (${box.kind})` : ""}${box.waiting ? ", not shown yet: it draws in when your voice reaches it" : ""}: ${px(box.width, box.height)}${box.fitScale && box.fitScale !== 1 ? `, drawn at ${box.fitScale}×` : ""}${box.commands.length ? `, commands: ${box.commands.join(", ")}` : ""}`),
    problems,
    advice: problems.length || advice.length ? advice : ["Every box fits on the screen and is readable."],
  };
}
