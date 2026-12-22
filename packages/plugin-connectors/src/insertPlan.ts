/**
 * @module
 * `board.connector.insert_block` (#45, #1901): a block put into a connector, in one of two
 * places. `along` (the default) puts it into the middle, splitting the line in two, as the
 * reference whiteboard's Insert shape does: the block, of its kind's default size, is centered on
 * the point given or the middle between the line's two ends; the connector then runs from its start
 * to the block, and a second connector in the same style runs from the block to the old end,
 * keeping that end's anchor. Each label stays on the half it sat on, placed along that half as it
 * was along the whole line: a label before the middle on the first, one at the middle or past it on
 * the second. `end` puts the block past the line's end, as the reference whiteboard's Add object at
 * the end does: it sits a gap beyond the end in the line's direction (or centered on the point
 * given), and the line keeps its place and reaches the block, by a second connector in the same
 * style from an end block to it, or by moving a free end onto it. One change, one undo step.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["id, kind, place, at"] --> PLACE{"place"}
 *   PLACE -->|"along"| SPLIT["Block in the middle, the line split in two"]
 *   PLACE -->|"end"| END["Block past the end, the line reaches it"]
 * ```
 */
import {
  blockDefinition,
  type ConnectorLabel,
  type ConnectorTarget,
} from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import { type BoardOperation, MAX_COORDINATE } from "@notorious/protocol";
import {
  CommandError,
  type PlanBoard as Board,
  type PlanConnector as Connector,
} from "@notorious/commands";

/**
 * The places a block may be put in a connector: into the line's middle, splitting it, or past
 * its end.
 */
export const INSERT_PLACES = Object.freeze(["along", "end"] as const);

/**
 * One place.
 */
export type InsertPlace = (typeof INSERT_PLACES)[number];

/**
 * The board units between the line's end block (or free end) and a block added past it.
 */
export const END_GAP = 80;

/**
 * What `board.connector.insert_block` takes: the connector, the kind of block to put in it, the
 * place (`along` when left out) and where the block's middle goes, the line's middle for `along`
 * and a gap past the line's end for `end` when left out.
 */
export interface InsertBlockInput {
  readonly id: string;
  readonly kind: string;
  readonly place?: InsertPlace | undefined;
  readonly at?: { readonly x: number; readonly y: number };
}

/**
 * Where an end of a connector lies on the board: its block's middle, or its free point.
 */
function endPoint(board: Board, end: ConnectorTarget): { x: number; y: number } | undefined {
  if (typeof end !== "string") return { x: end.x, y: end.y };
  const block = board.block(end);
  return block === undefined ? undefined : { x: block.x + block.w / 2, y: block.y + block.h / 2 };
}

/**
 * The middle between a connector's two ends, or undefined when an end is gone.
 */
export function lineMiddle(board: Board, line: Connector): { x: number; y: number } | undefined {
  const from = endPoint(board, line.from);
  const to = endPoint(board, line.to);
  return from === undefined || to === undefined
    ? undefined
    : { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

/**
 * Each label's half and its place along that half: before the middle on the first, stretched to
 * the whole half; at the middle or past it on the second, the same way.
 */
export function splitLabels(labels: readonly ConnectorLabel[]): {
  readonly first: readonly ConnectorLabel[];
  readonly second: readonly ConnectorLabel[];
} {
  const along = (position: number) => Math.min(1, Math.max(0, position));
  return {
    first: labels.filter((label) => label.position < 0.5).map((label) => ({
      ...label,
      position: along(label.position * 2),
    })),
    second: labels.filter((label) => label.position >= 0.5).map((label) => ({
      ...label,
      position: along((label.position - 0.5) * 2),
    })),
  };
}

/**
 * The block to put in, of `kind`, centered on `at`: refused `bad_block` for a kind that is not a
 * card a line can join (a frame, a group, a drawing, an image, a board link), and `invalid` past
 * the edge of the board.
 */
function insertedBlock(
  kind: string,
  at: { readonly x: number; readonly y: number },
  id: string,
): BoardOperation {
  const definition = blockDefinition(kind);
  const fields = definition?.fields;
  const joinable = definition !== undefined && !definition.canContain && fields?.points !== true &&
    fields?.image !== true && fields?.target !== true && fields?.members !== true;
  if (definition === undefined || !joinable) {
    throw new CommandError("bad_block", `kind: ${kind} cannot be put into a line`);
  }
  const { w, h } = definition.defaultSize;
  const x = Math.round(at.x - w / 2);
  const y = Math.round(at.y - h / 2);
  if (![x, y, x + w, y + h].every((value) => Math.abs(value) <= MAX_COORDINATE)) {
    throw new CommandError("invalid", "the block would land past the edge of the board");
  }
  return {
    action: "add",
    block: { id, kind: definition.kind, x, y, w, h, title: definition.defaultTitle([]) },
  };
}

/**
 * Hands out ids for the blocks and connectors a plan makes, none twice and none the board holds.
 */
function idMaker(board: Board): (prefix: "b" | "c") => string {
  const made = new Set<string>();
  return (prefix) => {
    const id = newCopyId(
      prefix,
      (one) => made.has(one) || board.hasBlock(one) || board.hasConnector(one),
    );
    made.add(id);
    return id;
  };
}

/**
 * How far a box's edge is from its middle along the unit direction (`dx`, `dy`), where `half` is
 * the box's half width and half height.
 */
function reachAlong(
  half: { readonly w: number; readonly h: number },
  dx: number,
  dy: number,
): number {
  const across = Math.abs(dx) < 1e-9 ? Infinity : half.w / Math.abs(dx);
  const down = Math.abs(dy) < 1e-9 ? Infinity : half.h / Math.abs(dy);
  return Math.min(across, down);
}

/**
 * Where the middle of a block of `size` added past a connector's end goes: `END_GAP` beyond the
 * end block's edge (or the free end) in the direction the line runs, clear of both boxes; a line
 * with no length runs to the right. Undefined when an end is gone.
 */
export function endMiddle(
  board: Board,
  line: Connector,
  size: { readonly w: number; readonly h: number },
): { x: number; y: number } | undefined {
  const from = endPoint(board, line.from);
  const to = endPoint(board, line.to);
  if (from === undefined || to === undefined) return undefined;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const dx = length > 0 ? (to.x - from.x) / length : 1;
  const dy = length > 0 ? (to.y - from.y) / length : 0;
  const held = typeof line.to === "string" ? board.block(line.to) : undefined;
  const near = held === undefined ? 0 : reachAlong({ w: held.w / 2, h: held.h / 2 }, dx, dy);
  const far = reachAlong({ w: size.w / 2, h: size.h / 2 }, dx, dy);
  const step = near + END_GAP + far;
  return { x: to.x + dx * step, y: to.y + dy * step };
}

/**
 * The edits that put a block of `input.kind` past connector `line`'s end (#1901): the block, then
 * the way the line reaches it, a connector from the end block in the line's style, or the free
 * end moved onto the block.
 */
function planAtEnd(
  input: InsertBlockInput,
  board: Board,
  line: Connector,
  newId: (prefix: "b" | "c") => string,
): BoardOperation[] {
  const size = blockDefinition(input.kind)?.defaultSize ?? { w: 0, h: 0 };
  const middle = input.at ?? endMiddle(board, line, size);
  if (middle === undefined) {
    throw new CommandError("missing", `${input.id} has an end that is gone`);
  }
  const block = newId("b");
  const added = insertedBlock(input.kind, middle, block);
  if (typeof line.to !== "string") {
    return [added, { action: "reconnect", id: line.id, end: "to", block, anchor: "auto" }];
  }
  return [added, {
    action: "connect",
    id: newId("c"),
    from: line.to,
    to: block,
    ...(line.style === undefined ? {} : { style: { ...line.style } }),
  }];
}

/**
 * The edits that put a block of `input.kind` into connector `input.id` (#45, #1901), in the place
 * `input.place` names: the middle, splitting the line, unless it says `end`. Refuses a connector
 * that does not exist, or whose end is gone (`missing`), and a kind no line can join
 * (`bad_block`).
 */
export function planInsertBlock(input: InsertBlockInput, board: Board): BoardOperation[] {
  const line = board.connector(input.id);
  if (line === undefined) throw new CommandError("missing", `no connector ${input.id}`);
  const newId = idMaker(board);
  if (input.place === "end") return planAtEnd(input, board, line, newId);
  const middle = input.at ?? lineMiddle(board, line);
  if (middle === undefined) {
    throw new CommandError("missing", `${input.id} has an end that is gone`);
  }
  const block = newId("b");
  const second = newId("c");
  const { first, second: after } = splitLabels(line.labels ?? []);
  // The first half keeps its labels before the middle, moved along it; the rest go across.
  const relabel: BoardOperation[] = [
    ...first.map((label) => ({
      action: "label" as const,
      id: line.id,
      label: label.id,
      position: label.position,
    })),
    ...after.map((label) => ({ action: "label" as const, id: line.id, label: label.id, text: "" })),
  ];
  return [
    insertedBlock(input.kind, middle, block),
    { action: "reconnect", id: line.id, end: "to", block, anchor: "auto" },
    {
      action: "connect",
      id: second,
      from: block,
      to: line.to,
      ...(typeof line.to === "string" && line.toAnchor !== "auto"
        ? { toAnchor: line.toAnchor }
        : {}),
      ...(line.style === undefined ? {} : { style: { ...line.style } }),
      ...(after.length === 0 ? {} : { labels: after.map((label) => ({ ...label })) }),
    },
    ...relabel,
  ];
}
