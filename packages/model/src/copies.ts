/**
 * @module
 * Copies of blocks on a board (#192, #224, ADR-0066, ADR-0061): the edits that add a fragment's
 * blocks and connectors to a board under new ids, moved by an offset, and where a duplicate goes.
 * `board.block.duplicate` and `board.blocks.paste` both plan through here, so a copy is made one
 * way whichever asked for it: every block through `copyBlock`, which copies every field a block
 * has (a field a kind adds later travels too), parents kept inside the copy, connectors whose two
 * ends are copied, and the copy's top-level blocks put in the frame under their new middle or on
 * the board.
 *
 * Where a duplicate goes, as the reference whiteboard places it: to the right of what is copied
 * with a gap of DUPLICATE_GAP, or when something is there, left, then below, then above; when all
 * four are taken, to the right anyway. A direction asked for (Alt and an arrow) or an offset (the
 * last duplicate's, or an Alt drag's) is taken as asked, with no search.
 *
 * Nothing here reaches the CRDT: the board answers where its blocks are through its spatial
 * index, and the story harness's board answers the same questions from its own blocks.
 *
 * ```mermaid
 * flowchart LR
 *   FRAGMENT["Fragment"] --> SHIFT{"Offset"}
 *   SHIFT -->|"asked: an offset or a direction"| PLAN["copyOperations"]
 *   SHIFT -->|"Ctrl D: right, left, down, up, the first free"| FREE["The board's spatial index"] --> PLAN
 *   PLAN --> EDITS["add each block, new ids, parents first; connect; one change"]
 * ```
 */
import { copyTable } from "./blocks/tableValues.ts";
import {
  type BlockSpecification,
  type BoardOperation,
  type ConnectorTarget,
  type LineFormat,
  MAX_OPERATION_TEXT,
  type TextMark,
} from "@notorious/protocol";
import type { Block, BlockInput } from "./blocks/block.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { sliceFormat, type TextFormat } from "./blocks/textMarks.ts";
import {
  type BoardFragment,
  type FragmentBlock,
  type FragmentProblemCode,
  parentsFirst,
} from "./fragment.ts";
import { ITEM_ID, MAX_COORDINATE } from "./limits.ts";

/**
 * The gap between a block and its duplicate, in board units: the reference whiteboard's is not
 * published, so this is Notorious's own (#192, research), the same for Ctrl+D and Alt with an
 * arrow.
 */
export const DUPLICATE_GAP = 40;

/**
 * The directions a duplicate may go, in the order Ctrl+D tries them: right, left, down, up.
 */
export const DUPLICATE_DIRECTIONS = Object.freeze(["right", "left", "down", "up"] as const);

/**
 * One direction a duplicate may go.
 */
export type DuplicateDirection = (typeof DUPLICATE_DIRECTIONS)[number];

/**
 * A point on the board.
 */
export interface BoardPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * How far a copy moves from its original, in whole board units.
 */
export interface CopyShift {
  readonly dx: number;
  readonly dy: number;
}

/**
 * A copy's edits, or why it cannot be made.
 */
export type CopyResult<Value> =
  | ({ readonly ok: true } & Value)
  | { readonly ok: false; readonly code: FragmentProblemCode; readonly message: string };

/**
 * A block as a copy adds it: every field of `block`, under `id`, at `at`, in `parent` (null for
 * the board). The one place a block is copied, so a field a kind adds later is copied too.
 */
export function copyBlock(
  block: Block | FragmentBlock,
  id: string,
  at: BoardPoint,
  parent: string | null,
): BlockInput {
  // Reactions are a person's own: they go in the add edit apart from the block, for the board to
  // vouch for (#894, ADR-0184), never as a field the copy is written with.
  const { id: _id, parent: _parent, x: _x, y: _y, reactions: _reactions, ...fields } = block;
  return { ...fields, id, x: at.x, y: at.y, ...(parent === null ? {} : { parent }) };
}

/**
 * A new id for a block (`b`), a connector (`c`), a tag (`t`, ADR-0123), a layer (`l`, ADR-0134) or
 * a comment thread or message (`m`, ADR-0192): the letter and twelve random letters and digits,
 * as the page makes them, tried again while `taken` says it is used.
 */
export function newCopyId(
  prefix: "b" | "c" | "t" | "l" | "m",
  taken: (id: string) => boolean,
  random: (bound: number) => number = randomBelow,
): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (;;) {
    let id = prefix;
    for (let index = 0; index < 12; index++) id += alphabet[random(alphabet.length)];
    if (ITEM_ID.test(id) && !taken(id)) return id;
  }
}

/**
 * Random numbers drawn from the system's random source a batch at a time, since a copy of
 * thousands of blocks needs twelve for every id.
 */
const RANDOM_POOL = new Uint32Array(1_024);

/**
 * How many numbers of RANDOM_POOL are used; at its length a new batch is drawn.
 */
let randomUsed = RANDOM_POOL.length;

/**
 * A random whole number from 0 below `bound`, from the system's random source.
 */
function randomBelow(bound: number): number {
  if (randomUsed >= RANDOM_POOL.length) {
    crypto.getRandomValues(RANDOM_POOL);
    randomUsed = 0;
  }
  const value = RANDOM_POOL[randomUsed++] ?? 0;
  return value % bound;
}

/**
 * Where a copy's blocks go and what they get, for `copyOperations`.
 */
export interface CopyPlacement extends CopyShift {
  /**
   * The frame a top-level copy joins at its new middle, or null for the board.
   */
  frameFor(block: FragmentBlock, center: BoardPoint): string | null;
  /**
   * A new id the board does not use yet.
   */
  newId(prefix: "b" | "c"): string;
  /**
   * Whether the board has the layer with id `id` (ADR-0134): a copy naming a layer the board does
   * not have goes on Default. Left out, no copy keeps its layer.
   */
  hasLayer?(id: string): boolean;
  /**
   * The assets a paste points its copies at (#1674), by the id of the fragment's block: a new
   * document the core made from the source's value. When given, a fragment's own pointer is never
   * kept, so a paste never makes a second pointer at its source's document; a copy with no entry
   * points at nothing. Left out (a duplicate beside its original), a block's pointer is kept as it is.
   */
  readonly pointers?: ReadonlyMap<string, string>;
}

/**
 * The edits that add text longer than one edit carries: the first part with the block, the rest
 * inserted after it a part at a time, never splitting a character made of two UTF-16 units.
 */
export function addOperations(block: BlockInput): BoardOperation[] {
  const text = block.text ?? "";
  if (text.length <= MAX_OPERATION_TEXT) return [{ action: "add", block: specification(block) }];
  const parts: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + MAX_OPERATION_TEXT);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1] ?? "")) end--;
    parts.push(text.slice(start, end));
    start = end;
  }
  const [first = "", ...rest] = parts;
  // Each part carries the marks and lines inside it (ADR-0121), counted from its own start.
  const { marks: _marks, lines: _lines, ...plain } = block;
  const head = sliceFormat(text, block, 0, first.length, true);
  const operations: BoardOperation[] = [{
    action: "add",
    block: specification({ ...plain, text: first, ...head }),
  }];
  let at = first.length;
  for (const part of rest) {
    const format = editFormat(sliceFormat(text, block, at, at + part.length, false));
    operations.push({ action: "insert", id: block.id, at, text: part, ...format });
    at += part.length;
  }
  return operations;
}

/**
 * A text's format as an edit carries it, in lists of its own, each left out when it has none.
 */
function editFormat(format: TextFormat): { marks?: TextMark[]; lines?: LineFormat[] } {
  const { marks, lines } = format;
  return {
    ...(marks === undefined ? {} : { marks: marks.map((mark) => ({ ...mark })) }),
    ...(lines === undefined ? {} : { lines: lines.map((line) => ({ ...line })) }),
  };
}

/**
 * A block as an add edit carries it.
 */
function specification(block: BlockInput): BlockSpecification {
  const { points, image, marks, lines, tags, table, ...rest } = block;
  return {
    ...rest,
    ...(table === undefined ? {} : { table: copyTable(table) }),
    ...(points === undefined ? {} : { points: [...points] }),
    ...(image === undefined ? {} : { image: { ...image } }),
    ...editFormat({
      ...(marks === undefined ? {} : { marks }),
      ...(lines === undefined ? {} : { lines }),
    }),
    ...(tags === undefined ? {} : { tags: [...tags] }),
  };
}

/**
 * Whether a place is one the board accepts: within MAX_COORDINATE of the origin.
 */
function onBoard(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
}

/**
 * The refusal for a place past the board's edge, in the board's own words (`bad_number`).
 */
function pastTheEdge<Value>(): CopyResult<Value> {
  return {
    ok: false,
    code: "invalid",
    message: `x and y must be numbers from ${-MAX_COORDINATE} to ${MAX_COORDINATE}; ` +
      "the copy would land past the edge of the board",
  };
}

/**
 * The edits that add a fragment's blocks and connectors under new ids, each block moved by the
 * placement's offset, parents before what they hold, a top-level block in the frame its middle
 * lands in: one change, which one undo takes back. Answers the edits and the new ids of the
 * top-level blocks, the copies a person selects.
 */
export function copyOperations(
  fragment: BoardFragment,
  placement: CopyPlacement,
): CopyResult<{ readonly operations: BoardOperation[]; readonly created: string[] }> {
  const ids = new Map<string, string>();
  const operations: BoardOperation[] = [];
  const created: string[] = [];
  for (const block of parentsFirst(fragment.blocks)) {
    const at = { x: block.x + placement.dx, y: block.y + placement.dy };
    if (!onBoard(at.x) || !onBoard(at.y)) return pastTheEdge();
    const id = placement.newId("b");
    ids.set(block.id, id);
    // A block inside the copy stays in its frame's copy; a top-level one joins the frame its
    // middle lands in.
    const inner = block.parent === null ? undefined : ids.get(block.parent);
    const center = { x: at.x + block.w / 2, y: at.y + block.h / 2 };
    const parent = inner ?? placement.frameFor(block, center);
    if (inner === undefined) created.push(id);
    operations.push(
      ...withCarriedReactions(
        addOperations(
          pointedAt(keptLayer(copyBlock(block, id, at, parent), placement), block.id, placement),
        ),
        block,
      ),
    );
  }
  for (const connector of fragment.connectors) {
    const from = copiedEnd(connector.from, ids, placement);
    const to = copiedEnd(connector.to, ids, placement);
    if (from === null || to === null) return pastTheEdge();
    if (from === undefined || to === undefined) continue;
    // Its waypoints move with the copy, as a free end does (ADR-0198).
    const bends = connector.waypoints?.map((point) => ({
      x: point.x + placement.dx,
      y: point.y + placement.dy,
    }));
    if (bends?.some((point) => !onBoard(point.x) || !onBoard(point.y)) === true) {
      return pastTheEdge();
    }
    operations.push({
      action: "connect",
      id: placement.newId("c"),
      from,
      to,
      // Its labels come whole (ADR-0176); a fragment from before them carries one label string.
      ...(connector.labels !== undefined
        ? { labels: connector.labels }
        : connector.label === ""
        ? {}
        : { label: connector.label }),
      ...(bends === undefined ? {} : { waypoints: bends }),
      ...(connector.fromAnchor === undefined ? {} : { fromAnchor: connector.fromAnchor }),
      ...(connector.toAnchor === undefined ? {} : { toAnchor: connector.toAnchor }),
      ...(connector.style === undefined ? {} : { style: connector.style }),
    });
  }
  return { ok: true, operations, created };
}

/**
 * `operations` (a copy's add edit and the inserts after it) with the add edit carrying the
 * reactions of `block` and the id it was copied from (#894, ADR-0184). The board, not the edit,
 * decides which reactions are written: the writer's own and those the original still holds. A block
 * with none is left as it is.
 */
export function withCarriedReactions(
  operations: readonly BoardOperation[],
  block: Block | FragmentBlock,
): BoardOperation[] {
  const reactions = block.reactions;
  if (reactions === undefined || reactions.length === 0) return [...operations];
  return operations.map((operation) =>
    operation.action === "add"
      ? {
        ...operation,
        block: {
          ...operation.block,
          reactions: reactions.map((each) => ({
            emoji: each.emoji,
            by: each.by.map((by) => ({ ...by })),
          })),
          reactionsOf: block.id,
        },
      }
      : operation
  );
}

/**
 * `block` pointing at the asset the placement names for fragment block `source`, when the
 * placement has pointers: its own pointer is never kept, and a block with no entry points at
 * nothing.
 */
function pointedAt(block: BlockInput, source: string, placement: CopyPlacement): BlockInput {
  if (placement.pointers === undefined) return block;
  const { content: _content, ...rest } = block;
  const asset = placement.pointers.get(source);
  return asset === undefined ? rest : { ...rest, content: { asset } };
}

/**
 * A copy as it goes on the board: on the layer it names when the board has it (ADR-0134), else on
 * Default.
 */
function keptLayer(block: BlockInput, placement: CopyPlacement): BlockInput {
  if (block.layer === undefined || placement.hasLayer?.(block.layer) === true) return block;
  const { layer: _layer, ...rest } = block;
  return rest;
}

/**
 * A connector's end as its copy holds it: the copy of its block, undefined when that block is not
 * copied, or a free end moved by the placement's offset (ADR-0089), null when that lands past the
 * edge of the board.
 */
function copiedEnd(
  end: ConnectorTarget,
  ids: ReadonlyMap<string, string>,
  placement: CopyPlacement,
): ConnectorTarget | null | undefined {
  if (typeof end === "string") return ids.get(end);
  const at = { x: end.x + placement.dx, y: end.y + placement.dy };
  return onBoard(at.x) && onBoard(at.y) ? at : null;
}

/**
 * Whether a block of a fragment joins the frame its copy lands in: a card does, a frame never
 * joins another (the move rule of #110).
 */
export function joinsFrames(block: FragmentBlock): boolean {
  return blockDefinition(block.kind)?.layer === "card";
}

/**
 * The offset that puts a copy `gap` units past the fragment's bounds in `direction`.
 */
export function shiftToward(
  bounds: BoardFragment["origin"]["bounds"],
  direction: DuplicateDirection,
  gap: number = DUPLICATE_GAP,
): CopyShift {
  switch (direction) {
    case "right":
      return { dx: Math.round(bounds.w + gap), dy: 0 };
    case "left":
      return { dx: -Math.round(bounds.w + gap), dy: 0 };
    case "down":
      return { dx: 0, dy: Math.round(bounds.h + gap) };
    case "up":
      return { dx: 0, dy: -Math.round(bounds.h + gap) };
  }
}

/**
 * Whether every block of a fragment, moved by `shift`, stays on the board.
 */
export function shiftFits(fragment: BoardFragment, shift: CopyShift): boolean {
  return fragment.blocks.every((block) =>
    onBoard(block.x + shift.dx) && onBoard(block.y + shift.dy)
  );
}

/**
 * What a duplicate asks for: an offset to repeat, a direction to go, or neither, which searches.
 */
export interface DuplicateRequest {
  readonly direction?: DuplicateDirection | undefined;
  readonly offset?: BoardPoint | undefined;
}

/**
 * Where a duplicate of `fragment` goes: the offset or the direction asked for, else the first of
 * right, left, below and above whose rectangle `free` says nothing occupies, else right. A place
 * past the board's edge is passed over in the search and refused when asked for.
 */
export function duplicateShift(
  fragment: BoardFragment,
  request: DuplicateRequest,
  free: (rect: BoardFragment["origin"]["bounds"]) => boolean,
): CopyResult<{ readonly shift: CopyShift }> {
  const bounds = fragment.origin.bounds;
  const asked = request.offset !== undefined
    ? { dx: Math.round(request.offset.x), dy: Math.round(request.offset.y) }
    : request.direction === undefined
    ? undefined
    : shiftToward(bounds, request.direction);
  if (asked !== undefined) {
    return shiftFits(fragment, asked) ? { ok: true, shift: asked } : pastTheEdge();
  }
  // The search: the first free side that stays on the board, else the first side that does.
  const sides = DUPLICATE_DIRECTIONS.map((direction) => shiftToward(bounds, direction))
    .filter((shift) => shiftFits(fragment, shift));
  const open = sides.find((shift) =>
    free({ x: bounds.x + shift.dx, y: bounds.y + shift.dy, w: bounds.w, h: bounds.h })
  );
  const chosen = open ?? sides[0];
  return chosen === undefined ? pastTheEdge() : { ok: true, shift: chosen };
}
