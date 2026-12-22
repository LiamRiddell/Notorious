/**
 * @module
 * The board's frames as the Frames panel lists them (#104): every frame, the frames inside a frame
 * indented under it, and the frames of one level in the board's order of frames (#139, ADR-0205):
 * those given a place first, then the rest in reading order, top to bottom and then left to right.
 * Next and previous frame walk the same list. The Frames panel itself, and how its rows are dragged
 * and stepped in the order, are the frames plugin's (ADR-0399).
 * Pure: it reads blocks and answers rows, so a board of 1,000 frames is listed in one pass.
 */
import type { SceneBlock } from "@notorious/canvas";
import { FRAME, inFrameOrder } from "@notorious/model/blocks";

/**
 * One frame's row in the panel.
 */
export interface FrameRow {
  readonly id: string;
  /**
   * What the row says: the frame's name, or "Frame" for one with none.
   */
  readonly name: string;
  /**
   * How many frames it is inside, 0 for one on the board.
   */
  readonly depth: number;
  /**
   * The frame it is right inside, or null for one on the board: frames are ordered among the
   * frames of their own level (#139).
   */
  readonly level: string | null;
  /**
   * Whether the frame hides its content (ADR-0090), shown by an eye in the row.
   */
  readonly hidden: boolean;
}

/**
 * The name a frame with no name of its own is listed by, as the board draws it.
 */
export const UNNAMED_FRAME = "Frame";

/**
 * The frames among `blocks` as the panel lists them: each level in the order of frames, a frame's
 * own frames right after it, one level deeper. A frame whose parent is no frame on the board is on
 * the board's level, and frames on a loop of parents, which a broken board could hold, are listed
 * once each on the board's level.
 */
export function frameRows(blocks: readonly SceneBlock[]): FrameRow[] {
  const frames = new Map<string, SceneBlock>();
  for (const block of blocks) if (block.kind === FRAME.kind) frames.set(block.id, block);
  const children = new Map<string | null, SceneBlock[]>();
  const levelOf = (frame: SceneBlock) =>
    frame.parent !== null && frames.has(frame.parent) ? frame.parent : null;
  for (const frame of frames.values()) {
    const parent = levelOf(frame);
    const listed = children.get(parent) ?? [];
    listed.push(frame);
    children.set(parent, listed);
  }
  const sorted = inFrameOrder<SceneBlock>;
  const rows: FrameRow[] = [];
  const seen = new Set<string>();
  // Depth first with a stack of its own, so a deep chain of frames never runs out of calls.
  const visit = (start: readonly SceneBlock[], depth: number) => {
    const pending = sorted(start).reverse().map((frame) => ({ frame, depth }));
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (seen.has(next.frame.id)) continue;
      seen.add(next.frame.id);
      rows.push(rowOf(next.frame, next.depth, levelOf(next.frame)));
      const inside = sorted(children.get(next.frame.id) ?? []).reverse();
      for (const child of inside) pending.push({ frame: child, depth: next.depth + 1 });
    }
  };
  visit(children.get(null) ?? [], 0);
  // Frames on a loop of parents reach no frame on the board: each is listed once, at the top.
  visit([...frames.values()].filter((frame) => !seen.has(frame.id)), 0);
  return rows;
}

/**
 * A frame's row.
 */
function rowOf(frame: SceneBlock, depth: number, level: string | null): FrameRow {
  const name = frame.title.trim();
  return {
    id: frame.id,
    name: name === "" ? UNNAMED_FRAME : name,
    depth,
    level,
    hidden: frame.contentHidden === true,
  };
}

/**
 * The frame `step` rows from `current` in the list, going round at either end: the first frame
 * (or the last, stepping back) when `current` is none or no frame listed. Null for no frames.
 */
export function steppedFrame(
  rows: readonly FrameRow[],
  current: string | null,
  step: 1 | -1,
): string | null {
  if (rows.length === 0) return null;
  const at = current === null ? -1 : rows.findIndex((row) => row.id === current);
  if (at < 0) return (step === 1 ? rows[0] : rows[rows.length - 1])?.id ?? null;
  return rows[(at + step + rows.length) % rows.length]?.id ?? null;
}
