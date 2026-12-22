/**
 * @module
 * The board's order of frames (#139, ADR-0205), which the Frames panel lists, next and previous
 * frame walk and a presentation follows. A frame may hold a stacking key in `frameOrder`; keyed
 * frames come first, by key and then by id, and every frame without a key after them, in reading
 * order: by rows, top to bottom, and each row left to right. A board where nobody has ordered a
 * frame reads entirely in reading order, as every board did before.
 *
 * Pure: it reads frames and answers them sorted, so 1,000 frames sort in one pass.
 */

/**
 * What the order reads of a frame: its id, its place and its key, when it has one.
 */
export interface SequencedFrame {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly frameOrder?: string;
}

/**
 * How far two frames' tops may differ, in board units, and still read as one row: frames laid
 * side by side are rarely placed to the unit.
 */
export const ROW_TOLERANCE = 40;

/**
 * Compares two frames by id, the last word when everything else is equal.
 */
function byId(one: { readonly id: string }, other: { readonly id: string }): number {
  return one.id < other.id ? -1 : one.id > other.id ? 1 : 0;
}

/**
 * Frames in reading order: by rows, top to bottom, a row being the frames whose tops lie within
 * ROW_TOLERANCE of its first frame's, and each row left to right. Frames at a place that is no
 * number (a broken board) come last, by id. The order is the same whatever order they came in.
 */
export function inReadingOrder<Frame extends Pick<SequencedFrame, "id" | "x" | "y">>(
  frames: readonly Frame[],
): Frame[] {
  const placed = frames.filter((frame) => Number.isFinite(frame.x) && Number.isFinite(frame.y));
  const lost = frames.filter((frame) => !(Number.isFinite(frame.x) && Number.isFinite(frame.y)))
    .toSorted(byId);
  const down = placed.toSorted((one, other) =>
    one.y - other.y || one.x - other.x || byId(one, other)
  );
  const rows: Frame[][] = [];
  let top = -Infinity;
  for (const frame of down) {
    if (frame.y - top > ROW_TOLERANCE || rows.length === 0) {
      rows.push([]);
      top = frame.y;
    }
    rows[rows.length - 1]?.push(frame);
  }
  const across = rows.flatMap((row) =>
    row.toSorted((one, other) => one.x - other.x || byId(one, other))
  );
  return [...across, ...lost];
}

/**
 * Frames in the board's order: those with a key by key, two with one key by id, then those
 * without one in reading order. Keys compare as plain text, as stacking keys do.
 */
export function inFrameOrder<Frame extends SequencedFrame>(frames: readonly Frame[]): Frame[] {
  const keyed = frames.filter((frame) => frame.frameOrder !== undefined).toSorted((one, other) => {
    const oneKey = one.frameOrder ?? "";
    const otherKey = other.frameOrder ?? "";
    return oneKey < otherKey ? -1 : oneKey > otherKey ? 1 : byId(one, other);
  });
  const unkeyed = frames.filter((frame) => frame.frameOrder === undefined);
  return [...keyed, ...inReadingOrder(unkeyed)];
}
