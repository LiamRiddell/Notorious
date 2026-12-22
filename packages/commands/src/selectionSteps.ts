/**
 * @module
 * Moving the selection from block to block (#190, ADR-0111), as the reference whiteboard's keyboard
 * navigation does: the next or previous block in reading order, the nearest block in a direction, a
 * frame's children and a block's frame. Each step stays among the blocks that share a frame with
 * the selected block (its scope), or the top of the board, so stepping into and out of frames is a
 * step of its own. Locked blocks are stepped to, since a keyboard user must be able to reach
 * them; blocks a frame hides and connectors are passed over.
 *
 * Reading order: blocks sorted by their top, gathered into rows, where a block joins the row when
 * its middle lies between the top and bottom of the row's first block; rows top to bottom, each
 * left to right; two blocks with the same box go lower first, then by id.
 *
 * ```mermaid
 * flowchart LR
 *   CURRENT["The selected block"] --> SCOPE["Its frame, or the top"]
 *   SCOPE --> ORDER["Reading order"]
 *   ORDER --> NEXT["Next, previous"]
 *   SCOPE --> CONE["Nearest in a direction"]
 *   CURRENT --> UP["Its frame"]
 *   CURRENT --> DOWN["A frame's children"]
 * ```
 */
import { centerOf } from "@notorious/common";
import { isGroupKind } from "@notorious/model/blocks";
import {
  isFraming,
  type SelectionItem,
  type SelectionPlace,
  type SelectionPlan,
  type SelectionSource,
  standing,
} from "./selectionPlans.ts";

/**
 * The four directions the nearest block is looked for in.
 */
export const STEP_DIRECTIONS = Object.freeze(["left", "right", "up", "down"] as const);

/**
 * One direction.
 */
export type StepDirection = (typeof STEP_DIRECTIONS)[number];

/**
 * A block with where it sits.
 */
interface Placed {
  readonly id: string;
  readonly place: SelectionPlace;
}

/**
 * What a step says when the scope holds no block to go to.
 */
export const NOTHING_TO_STEP = "There is nothing here to move to";

/**
 * What stepping into a selection that is not one frame or group says.
 */
export const NOT_ONE_FRAME = "Select one frame or group to move into it";

/**
 * What stepping into an empty frame says.
 */
export const EMPTY_FRAME = "This frame holds nothing to move to";

/**
 * What entering a selection that is not one group says.
 */
export const NOT_ONE_GROUP = "Select one group to enter it";

/**
 * What a direction with no block in it says.
 */
export function nothingToward(direction: StepDirection): string {
  const way = { left: "to the left", right: "to the right", up: "above", down: "below" };
  return `There is nothing ${way[direction]}`;
}

/**
 * An item that is a block the steps can go to: placed, shown and measurable.
 */
function placed(item: SelectionItem | undefined): Placed | undefined {
  const place = item?.place;
  if (item === undefined || place === undefined || item.concealed) return undefined;
  if (![place.x, place.y, place.w, place.h].every(Number.isFinite)) return undefined;
  return { id: item.id, place };
}

/**
 * The block the steps start from: the last block of the selection that is still on the board.
 */
export function currentBlock(
  source: SelectionSource,
  current: readonly string[],
): Placed | undefined {
  const kept = standing(source, current);
  for (let at = kept.length - 1; at >= 0; at--) {
    const block = placed(source.item(kept[at] ?? ""));
    if (block !== undefined) return block;
  }
  return undefined;
}

/**
 * The blocks directly in `parent` (null: the top of the board) the steps can go to.
 */
function scopeOf(source: SelectionSource, parent: string | null): Placed[] {
  const found: Placed[] = [];
  for (const item of source.items()) {
    const block = placed(item);
    if (block !== undefined && block.place.parent === parent) found.push(block);
  }
  return found;
}

/**
 * Orders two blocks by `key`, then the lower first, then by id.
 */
function byThenStack(key: (block: Placed) => number) {
  return (one: Placed, other: Placed): number =>
    key(one) - key(other) ||
    (one.place.z < other.place.z ? -1 : one.place.z > other.place.z ? 1 : 0) ||
    (one.id < other.id ? -1 : one.id > other.id ? 1 : 0);
}

/**
 * Blocks in reading order: rows top to bottom, each left to right.
 */
export function readingOrder<Block extends Placed>(blocks: readonly Block[]): Block[] {
  const rows: Block[][] = [];
  let row: Block[] = [];
  for (const block of [...blocks].sort(byThenStack((each) => each.place.y))) {
    const first = row[0]?.place;
    const middle = block.place.y + block.place.h / 2;
    if (first !== undefined && middle >= first.y && middle <= first.y + first.h) {
      row.push(block);
      continue;
    }
    if (row.length > 0) rows.push(row);
    row = [block];
  }
  if (row.length > 0) rows.push(row);
  return rows.flatMap((each) => each.sort(byThenStack((block) => block.place.x)));
}

/**
 * `board.selection.next` and `.previous`: the block after the selected one in reading order, or
 * before it with `step` -1, wrapping at the ends; with no block selected, the first or the last at
 * the top of the board.
 */
export function planStep(
  source: SelectionSource,
  current: readonly string[],
  step: 1 | -1,
): SelectionPlan {
  // With one line selected the same keys walk along the lines of the block it leaves.
  if (onlyLine(source, current) !== undefined) {
    return planWalk(source, current, "line", step === 1 ? "next" : "previous");
  }
  const from = currentBlock(source, current);
  const order = readingOrder(scopeOf(source, from?.place.parent ?? null));
  const at = from === undefined ? -1 : order.findIndex((block) => block.id === from.id);
  const start = at >= 0 ? at : step === 1 ? -1 : 0;
  const next = order[(start + step + order.length) % Math.max(order.length, 1)];
  if (next === undefined) return unchanged(source, current, NOTHING_TO_STEP);
  return { selection: [next.id], dropped: [], note: null };
}

/**
 * How far along `direction` a point lies from another, and how far across it.
 */
function along(
  direction: StepDirection,
  dx: number,
  dy: number,
): { readonly ahead: number; readonly aside: number } {
  if (direction === "right") return { ahead: dx, aside: Math.abs(dy) };
  if (direction === "left") return { ahead: -dx, aside: Math.abs(dy) };
  if (direction === "down") return { ahead: dy, aside: Math.abs(dx) };
  return { ahead: -dy, aside: Math.abs(dx) };
}

/**
 * `board.selection.nearest`: the block nearest the selected one whose middle lies in `direction`,
 * within a quarter turn about it, by the distance between middles. With `add`, it joins the
 * selection, last, so the next step goes on from it. With no block selected, the first in reading
 * order.
 */
export function planNearest(
  source: SelectionSource,
  current: readonly string[],
  direction: StepDirection,
  add: boolean,
): SelectionPlan {
  // With one line selected the arrow goes to the block at its end that way.
  if (onlyLine(source, current) !== undefined) return planWalk(source, current, "block", direction);
  const from = currentBlock(source, current);
  if (from === undefined) return planStep(source, current, 1);
  const start = centerOf(from.place);
  let best: { readonly id: string; readonly distance: number } | undefined;
  for (const block of readingOrder(scopeOf(source, from.place.parent))) {
    if (block.id === from.id) continue;
    // Within the quarter turn: further ahead than aside.
    const middle = centerOf(block.place);
    const { ahead, aside } = along(direction, middle.x - start.x, middle.y - start.y);
    if (ahead <= 0 || aside > ahead) continue;
    const distance = Math.hypot(ahead, aside);
    if (best === undefined || distance < best.distance) best = { id: block.id, distance };
  }
  if (best === undefined) return unchanged(source, current, nothingToward(direction));
  if (!add) return { selection: [best.id], dropped: [], note: null };
  const kept = standing(source, current).filter((id) => id !== best.id);
  return { selection: [...kept, best.id], dropped: [], note: null };
}

/**
 * `board.selection.children`: with one frame or group selected, the blocks it holds directly, in
 * reading order (#189). Anything else is left as it was and says why.
 */
export function planChildren(source: SelectionSource, current: readonly string[]): SelectionPlan {
  const kept = standing(source, current);
  const only = kept.length === 1 ? source.item(kept[0] ?? "") : undefined;
  if (only === undefined || !(isFraming(only.kind) || isGroupKind(only.kind))) {
    return unchanged(source, current, NOT_ONE_FRAME);
  }
  const children = readingOrder(scopeOf(source, only.id));
  if (children.length === 0) return unchanged(source, current, EMPTY_FRAME);
  return { selection: children.map((block) => block.id), dropped: [], note: null };
}

/**
 * `app.selection.enter_group` (#1822, rule T6): with one group selected, or `group` named, the
 * group's first member in reading order, selected alone, which is entering the group; Escape steps
 * back out to the group. Anything else is left as it was and says why.
 */
export function planEnterGroup(
  source: SelectionSource,
  current: readonly string[],
  group?: string,
): SelectionPlan {
  const kept = standing(source, current);
  const named = group ?? (kept.length === 1 ? kept[0] : undefined);
  const only = named === undefined ? undefined : source.item(named);
  if (only === undefined || !isGroupKind(only.kind)) {
    return unchanged(source, current, NOT_ONE_GROUP);
  }
  const [first] = readingOrder(scopeOf(source, only.id));
  if (first === undefined) return unchanged(source, current, EMPTY_FRAME);
  return { selection: [first.id], dropped: [], note: null };
}

/**
 * The group the selection is working inside (#189, ADR-0133): the group every selected block sits
 * directly in, or null when they sit in different places or in no group.
 */
export function enteredGroup(source: SelectionSource, current: readonly string[]): string | null {
  const kept = standing(source, current);
  const parents = new Set(kept.map((id) => placed(source.item(id))?.place.parent ?? null));
  const [parent] = parents;
  if (parents.size !== 1 || parent === undefined || parent === null) return null;
  return isGroupKind(source.item(parent)?.kind) ? parent : null;
}

/**
 * `board.selection.parent`: the frame or group holding the selected block, one level up each time. At the
 * top of the board the selection is left as it was.
 */
export function planParent(source: SelectionSource, current: readonly string[]): SelectionPlan {
  // A selected line goes back to the block it leaves, the way a block goes up to its frame.
  const line = onlyLine(source, current);
  if (line !== undefined) {
    const anchor = anchorOf(source, line);
    return anchor === undefined
      ? unchanged(source, current, NO_LINE_BLOCK)
      : { selection: [anchor.id], dropped: [], note: null };
  }
  const parent = currentBlock(source, current)?.place.parent ?? null;
  const frame = parent === null ? undefined : placed(source.item(parent));
  if (frame === undefined) return unchanged(source, current, null);
  return { selection: [frame.id], dropped: [], note: null };
}

/**
 * The selection as it stands, with `note`.
 */
function unchanged(
  source: SelectionSource,
  current: readonly string[],
  note: string | null,
): SelectionPlan {
  return { selection: standing(source, current), dropped: [], note };
}

/**
 * What walking a block's lines says when it has none.
 */
export const NO_LINES = "This block has no lines to walk";

/**
 * What walking from a line says when none of its ends is on a block.
 */
export const NO_LINE_BLOCK = "This line joins no block to walk from";

/**
 * What walking says when nothing that can walk is selected.
 */
export const NOTHING_TO_WALK = "Select a block or a line to walk along its lines";

/**
 * What walking says for a direction that does not go with the way asked: lines are walked with
 * next and previous, blocks with the four arrows.
 */
export const WRONG_WAY =
  "Walk lines with next or previous, and blocks with left, right, up or down";

/**
 * How a walk goes: along the lines leaving a block, or to the block at a line's end.
 */
export const WALK_ALONG = Object.freeze(["line", "block"] as const);

/**
 * Which way a walk goes: next and previous along lines, the four directions along blocks.
 */
export const WALK_DIRECTIONS = Object.freeze(
  ["next", "previous", "left", "right", "up", "down"] as const,
);

/**
 * One walk direction.
 */
export type WalkDirection = (typeof WALK_DIRECTIONS)[number];

/**
 * The line selected alone: a connector that is not concealed; undefined for anything else.
 */
function onlyLine(source: SelectionSource, current: readonly string[]): SelectionItem | undefined {
  const kept = standing(source, current);
  const item = kept.length === 1 ? source.item(kept[0] ?? "") : undefined;
  return item !== undefined && item.kind === "connector" && !item.concealed ? item : undefined;
}

/**
 * The block a line is walked from: the first of its ends that is a block the steps can go to.
 */
function anchorOf(source: SelectionSource, line: SelectionItem): Placed | undefined {
  for (const end of line.ends) {
    const block = placed(source.item(end));
    if (block !== undefined) return block;
  }
  return undefined;
}

/**
 * The lines leaving `block`, clockwise from the top by the way their far ends lie: a line whose
 * far end is no block (a free end, or a loop back to the block) comes last, then by id.
 */
function linesAround(source: SelectionSource, block: Placed): SelectionItem[] {
  const middle = centerOf(block.place);
  const around: { readonly line: SelectionItem; readonly turn: number }[] = [];
  for (const item of source.linesAt?.(block.id) ?? source.items()) {
    if (item.kind !== "connector" || item.concealed || !item.ends.includes(block.id)) continue;
    const far = placed(source.item(item.ends.find((end) => end !== block.id) ?? ""));
    let turn = Number.POSITIVE_INFINITY;
    if (far !== undefined) {
      const there = centerOf(far.place);
      // Clockwise from the top, in [0, a full turn).
      const angle = Math.atan2(there.x - middle.x, middle.y - there.y);
      turn = angle < 0 ? angle + 2 * Math.PI : angle;
    }
    around.push({ line: item, turn });
  }
  return around
    .sort((one, other) =>
      (one.turn === other.turn ? 0 : one.turn < other.turn ? -1 : 1) ||
      (one.line.id < other.line.id ? -1 : one.line.id > other.line.id ? 1 : 0)
    )
    .map((each) => each.line);
}

/**
 * `board.selection.walk` (#1830): along lines, from a block to the line leaving it clockwise from
 * the top (next) or counterclockwise (previous), and from a line to the next or previous line
 * leaving the same block; along blocks, from a line to the block at its end in a direction, and
 * from a block to the nearest one that way. Anything else is left as it was and says why.
 */
export function planWalk(
  source: SelectionSource,
  current: readonly string[],
  way: "line" | "block",
  direction: WalkDirection,
): SelectionPlan {
  const line = onlyLine(source, current);
  if (way === "block") {
    if (direction === "next" || direction === "previous") {
      return unchanged(source, current, WRONG_WAY);
    }
    if (line === undefined) return planNearest(source, current, direction, false);
    const ends = line.ends.flatMap((end) => placed(source.item(end)) ?? []);
    const [first, second] = ends;
    if (first === undefined) return unchanged(source, current, NO_LINE_BLOCK);
    if (second === undefined) return { selection: [first.id], dropped: [], note: null };
    // The end farthest ahead in the direction is the one the arrow goes to.
    const one = centerOf(first.place);
    const other = centerOf(second.place);
    const { ahead } = along(direction, other.x - one.x, other.y - one.y);
    return { selection: [ahead > 0 ? second.id : first.id], dropped: [], note: null };
  }
  if (direction !== "next" && direction !== "previous") {
    return unchanged(source, current, WRONG_WAY);
  }
  const step = direction === "next" ? 1 : -1;
  const from = line === undefined ? currentBlock(source, current) : anchorOf(source, line);
  if (from === undefined) {
    return unchanged(source, current, line === undefined ? NOTHING_TO_WALK : NO_LINE_BLOCK);
  }
  const around = linesAround(source, from);
  if (around.length === 0) return unchanged(source, current, NO_LINES);
  const at = line === undefined ? -1 : around.findIndex((each) => each.id === line.id);
  const to = at < 0
    ? (step === 1 ? 0 : around.length - 1)
    : (at + step + around.length) % around.length;
  return { selection: [around[to]?.id ?? ""], dropped: [], note: null };
}
