/**
 * @module
 * How the Frames panel's rows move in the board's order of frames (#139): the frames a drag takes,
 * the reorder a drop runs and the one Alt with Up or Down runs, each a `board.frame.reorder` call.
 * The order itself and the rows are the core's (`frameRows`, `@notorious/app/plugin`'s `FrameRow`).
 * Pure: it reads rows and answers calls.
 */
import type { FrameRow, PageCall } from "@notorious/app/plugin";

/**
 * The frames a drag of row `id` moves (#139): every selected frame of its level, in the panel's
 * order, when the row is selected, so Ctrl or Cmd picks several to move together; else the row's
 * frame alone. Empty for a row not listed.
 */
export function draggedFrames(
  rows: readonly FrameRow[],
  id: string,
  selected: ReadonlySet<string>,
): string[] {
  const row = rows.find((each) => each.id === id);
  if (row === undefined) return [];
  if (!selected.has(id)) return [id];
  return rows.filter((each) => each.level === row.level && selected.has(each.id))
    .map((each) => each.id);
}

/**
 * The reorder a drop of `dragged` on the `position` side of row `target` runs, or null when the
 * drop changes nothing the panel allows: a target among the dragged frames, or on another level.
 */
export function dropCall(
  rows: readonly FrameRow[],
  dragged: readonly string[],
  target: string,
  position: "before" | "after",
): PageCall | null {
  const row = rows.find((each) => each.id === target);
  if (row === undefined || dragged.length === 0 || dragged.includes(target)) return null;
  const level = rows.find((each) => each.id === dragged[0])?.level;
  if (level === undefined || level !== row.level) return null;
  return {
    command: "board.frame.reorder",
    input: { ids: [...dragged], frame: target, place: position },
  };
}

/**
 * The reorder that moves row `id` one place up (`-1`) or down (`1`) among the frames of its level,
 * as Alt with Up or Down does; null at either end.
 */
export function stepCall(
  rows: readonly FrameRow[],
  id: string,
  direction: 1 | -1,
): PageCall | null {
  const row = rows.find((each) => each.id === id);
  if (row === undefined) return null;
  const level = rows.filter((each) => each.level === row.level);
  const beside = level[level.indexOf(row) + direction];
  if (beside === undefined) return null;
  return {
    command: "board.frame.reorder",
    input: { ids: [id], frame: beside.id, place: direction === -1 ? "before" : "after" },
  };
}
