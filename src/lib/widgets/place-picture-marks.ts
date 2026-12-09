/** A numbered pin on part of a picture; x and y are percent of the picture from its top-left corner. */
export type PictureMark = { x: number; y: number; label: string };

type Size = { width: number; height: number };
export type PlacedMark = PictureMark & { index: number; left: number; top: number };

/**
 * Where a picture is drawn inside its frame under object-fit contain (letterboxed) or cover (cropped).
 * Null until both sizes are known: an SVG without its own size reports 0 x 0, and then marks fall back to the frame.
 */
export function drawnPictureRect(frame: Size, natural: Size, fit: "contain" | "cover") {
  if (!(frame.width > 0 && frame.height > 0 && natural.width > 0 && natural.height > 0)) return null;
  const scale = (fit === "cover" ? Math.max : Math.min)(frame.width / natural.width, frame.height / natural.height);
  const width = natural.width * scale;
  const height = natural.height * scale;
  return { left: (frame.width - width) / 2, top: (frame.height - height) / 2, width, height };
}

/** Each mark's spot in frame pixels; marks that cover cropped off the frame are left out, keeping their numbers. */
export function placePictureMarks(marks: PictureMark[], frame: Size, natural: Size, fit: "contain" | "cover"): PlacedMark[] {
  const drawn = drawnPictureRect(frame, natural, fit) ?? { left: 0, top: 0, ...frame };
  return marks
    .map((mark, index) => ({ ...mark, index, left: drawn.left + (mark.x / 100) * drawn.width, top: drawn.top + (mark.y / 100) * drawn.height }))
    .filter((mark) => mark.left >= 0 && mark.top >= 0 && mark.left <= frame.width && mark.top <= frame.height);
}
