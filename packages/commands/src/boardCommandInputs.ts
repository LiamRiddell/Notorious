/**
 * @module
 *
 * The fields, limits and plans the board edit commands share, and `edit`, which builds one edit command from them.
 */
import type { Board } from "@notorious/model";
import { BLOCK_KINDS, blockDefinition } from "@notorious/model/blocks";
import {
  BLOCK_STYLE,
  BOARD_ID_PATTERN,
  type BoardOperation,
  CONNECTOR_ANCHOR,
  FLIP_FLAG,
  FRAME_PRESET,
  FREE_END,
  HREF,
  IMAGE_ASSET,
  ITEM_ID_PATTERN,
  LAYER_NAME,
  MAX_LOCKED_BLOCKS,
  MAX_OPERATION_TEXT,
  MAX_STACK_KEY,
  normalizeRotation,
  readHref,
  ROTATION,
  STACK_KEY_PATTERN,
  STACK_KEY_RULE,
  STROKE_POINTS,
  TABLE_DATA,
  TEXT_LINES,
  TEXT_MARKS,
} from "@notorious/protocol";
import { FRAME_ORDER } from "./frameOrderField.ts";
import { isBlankText } from "./blankText.ts";
import { CommandError, type EditCommand, type PlanPlace } from "./registry.ts";
import {
  boolean,
  type Infer,
  list,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
  union,
} from "./schema.ts";

/**
 * The most blocks one `board.block.style` changes: a selection of a whole large board.
 */
export const MAX_STYLED_BLOCKS = 10_000;

/**
 * The most connectors one `board.connectors.remove` removes: every connector of a large board's
 * selection.
 */
export const MAX_REMOVED_CONNECTORS = 10_000;

/**
 * The input fields commands share.
 */
export const FIELDS = Object.freeze({
  block: text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block id" }),
  connector: text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A connector id" }),
  coordinate: number({ min: -1e9, max: 1e9, description: "Board units from the origin" }),
  size: number({ min: 1, max: 1e6, description: "Board units" }),
  title: text({ max: 500 }),
  text: text({ max: MAX_OPERATION_TEXT }),
  z: text({
    max: MAX_STACK_KEY,
    pattern: STACK_KEY_PATTERN,
    description: `Its place in the stacking order: ${STACK_KEY_RULE}, compared as plain text; ` +
      "leave it out to put the item on top",
  }),
  position: number({
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    whole: true,
    description: "A position in the text, in UTF-16 code units",
  }),
  target: text({
    max: 26,
    pattern: BOARD_ID_PATTERN,
    description: "The board a board link points at: its 26 character id, as board_list gives it",
  }),
  anchor: CONNECTOR_ANCHOR,
  preset: FRAME_PRESET,
  point: FREE_END,
  /**
   * What a connector's end holds: a block's id, or a point on the board for a free end (ADR-0089).
   */
  end: union([
    text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block id" }),
    FREE_END,
  ]),
});

/**
 * The most blocks one rotate command turns.
 */
export const MAX_ROTATED_BLOCKS = 10_000;

/**
 * The blocks a rotate names: one to 10,000, none twice.
 */
export const ROTATED_IDS = list(FIELDS.block, {
  min: 1,
  max: MAX_ROTATED_BLOCKS,
  unique: true,
  description: "The blocks to turn",
});

/**
 * The `rotate` edits that turn each of `ids` to `rotation` (ADR-0104), leaving out a block of a
 * kind that turns which is already at that angle, so turning it again changes nothing. A block
 * the board does not have, or one of a kind that does not turn, is kept, for the board to refuse
 * by name.
 */
export function rotateEdits(
  board: Board,
  ids: readonly string[],
  rotation: number,
): BoardOperation[] {
  const turned = normalizeRotation(rotation);
  return ids.flatMap((id): BoardOperation[] => {
    const block = board.block(id);
    const turns = block !== undefined && blockDefinition(block.kind)?.rotatable === true;
    if (turns && (block.rotation ?? 0) === turned) return [];
    return [{ action: "rotate", id, rotation: turned }];
  });
}

/**
 * The blocks a link names: one to 10,000, none twice.
 */
export const LINKED_IDS = list(FIELDS.block, {
  min: 1,
  max: MAX_ROTATED_BLOCKS,
  unique: true,
  description: "The blocks to link",
});

/**
 * What a link edit refuses: an address a block may not link to (#226).
 */
export const NOT_A_LINK = "href: a link must be a web page, an email address or a block link";

/**
 * Why a link card's address cannot be taken away (#181, ADR-0120).
 */
export const CARD_KEEPS_ADDRESS =
  "href: a link card keeps its address; give it another, or delete the card";

/**
 * The `link` edits that link each of `ids` to `href` (#226, ADR-0119), or with null or blank
 * text unlink it, leaving out a block already linked so. An address a block may not link to, and
 * unlinking a link card, are refused before any edit; a block the board does not have is kept,
 * for the board to refuse by name.
 */
export function linkEdits(
  board: Board,
  ids: readonly string[],
  href: string | null,
): BoardOperation[] {
  const stored = href === null || href.trim() === "" ? null : readHref(href);
  if (stored === undefined) throw new CommandError("invalid", NOT_A_LINK);
  return ids.flatMap((id): BoardOperation[] => {
    const block = board.block(id);
    if (stored === null && blockDefinition(block?.kind)?.fields.linkCard === true) {
      throw new CommandError("invalid", CARD_KEEPS_ADDRESS);
    }
    if (block !== undefined && (block.href ?? null) === stored) return [];
    return [{ action: "link", id, href: stored }];
  });
}

/**
 * The blocks Scale to original size names: one to 10,000, none twice.
 */
export const ORIGINAL_SIZE_IDS = list(FIELDS.block, {
  min: 1,
  max: MAX_ROTATED_BLOCKS,
  unique: true,
  description: "The blocks to set back to their original size",
});

/**
 * The edits that set each of `ids` back to its kind's original size about its middle (#78), as
 * one change: a block already that size is left as it is, and so is a block of a kind with none
 * (a frame, a text block). Refused with `missing` for a block the board does not have, and with
 * `bad_block` naming the kind when no block named has an original size, so an agent hears why
 * nothing changed.
 */
export function originalSizeEdits(board: Board, ids: readonly string[]): BoardOperation[] {
  const edits: BoardOperation[] = [];
  let sized = 0;
  let without: string | undefined;
  for (const id of ids) {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `no block ${id}`);
    const definition = blockDefinition(block.kind);
    const size = definition?.originalSize(block) ?? null;
    if (size === null) {
      without ??= definition?.noun.indefinite ?? "this block";
      continue;
    }
    sized++;
    if (block.w === size.w && block.h === size.h) continue;
    // About its middle: the block shrinks or grows evenly on every side.
    const x = Math.round(block.x + (block.w - size.w) / 2);
    const y = Math.round(block.y + (block.h - size.h) / 2);
    edits.push({ action: "move", id, x, y }, { action: "resize", id, w: size.w, h: size.h });
  }
  if (sized === 0 && without !== undefined) {
    throw new CommandError("bad_block", `${without} has no original size`);
  }
  return edits;
}

/**
 * The blocks a collapse or an expand names: one to 10,000, none twice.
 */
export const COLLAPSE_INPUT = object({
  ids: list(FIELDS.block, {
    min: 1,
    max: MAX_STYLED_BLOCKS,
    unique: true,
    description: "The blocks to collapse or expand",
  }),
});

/**
 * The `collapse` edits that set each of `ids` to `collapsed`, leaving out a block already that way
 * so collapsing a collapsed block changes nothing and takes no undo step. A block of a kind that
 * does not fold is kept like any other: the board refuses folding it with `bad_block`, naming the
 * kind, so the whole change is refused (#1506), while unfolding one an older board left folded is
 * allowed. Reading each block's kind here too would cost the 10,000 card collapse a second read
 * of every block (`cards.collapse.10k`). A block the board does not have is kept, for the board to
 * refuse by name.
 */
export function collapseEdits(
  ids: readonly string[],
  collapsed: boolean,
  board: Board,
): BoardOperation[] {
  const edits: BoardOperation[] = [];
  for (const id of ids) {
    // One field read, not the whole block: an unset field is open, and no field is no block.
    const stored = board.fieldOf(id, "collapsed");
    if (stored !== undefined && (stored === true) === collapsed) continue;
    edits.push({ action: "collapse", id, collapsed });
  }
  return edits;
}

/**
 * Builds an edit command from its parts, so each one reads as a single declaration. Its name
 * stays a literal type, so the app's rows and toolbar items can only name a command that exists.
 */
export function edit<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  input: Schema<Input>,
  plan: (input: Input, board: Board, at: PlanPlace) => readonly BoardOperation[],
  boardsNamed?: (input: Input) => readonly string[],
): EditCommand<Input> & { readonly name: Name } {
  const command = { kind: "edit", name, title, description, effect: "write", input, plan } as const;
  return boardsNamed === undefined ? command : { ...command, boardsNamed };
}

/**
 * A new block, as `board.block.add` takes it: the shared model a caller that builds or reads
 * the command's input describes it with.
 */
export const NEW_BLOCK = object({
  id: FIELDS.block,
  kind: oneOf(BLOCK_KINDS, "What kind of block"),
  x: FIELDS.coordinate,
  y: FIELDS.coordinate,
  w: FIELDS.size,
  h: FIELDS.size,
  title: optional(FIELDS.title),
  text: optional(FIELDS.text),
  parent: optional(FIELDS.block),
  collapsed: optional(boolean()),
  style: optional(BLOCK_STYLE),
  z: optional(FIELDS.z),
  target: optional(FIELDS.target),
  preset: optional(FIELDS.preset),
  contentHidden: optional(boolean("True to hide a frame's content behind a cover")),
  clip: optional(boolean("True to clip a frame's content at its edges")),
  frameOrder: optional(FRAME_ORDER),
  rotation: optional(ROTATION),
  flipX: optional(FLIP_FLAG),
  flipY: optional(FLIP_FLAG),
  href: optional(HREF),
  points: optional(STROKE_POINTS),
  image: optional(IMAGE_ASSET),
  marks: optional(TEXT_MARKS),
  lines: optional(TEXT_LINES),
  /**
   * The name of the layer it goes on (ADR-0134); Default when left out.
   */
  layer: optional(LAYER_NAME),
  /**
   * A table's columns, rows and view (#1250, ADR-0331); only a table takes them.
   */
  table: optional(TABLE_DATA),
});

/**
 * A new block, typed from `NEW_BLOCK`.
 */
export type NewBlock = Infer<typeof NEW_BLOCK>;

/**
 * The blocks a lock or an unlock names: one to 10,000, none twice.
 */
export const LOCK_IDS = object({
  ids: list(FIELDS.block, {
    min: 1,
    max: MAX_LOCKED_BLOCKS,
    unique: true,
    description: "The blocks",
  }),
});

/**
 * The lock edits that set each of `ids` to `locked`, leaving out a block already that way, so
 * locking a locked block (or unlocking an unlocked one) changes nothing. A block the board does
 * not have is kept, for the board to refuse by name.
 */
export function lockEdits(board: Board, ids: readonly string[], locked: boolean): BoardOperation[] {
  return ids.flatMap((id): BoardOperation[] => {
    // An id that names no block but a connector locks the line (#1099).
    if (!board.hasBlock(id) && board.hasConnector(id)) {
      return board.connectorLockOf(id)?.locked === locked
        ? []
        : [{ action: "lock", id, locked, item: "connector" }];
    }
    return board.lockOf(id)?.locked === locked ? [] : [{ action: "lock", id, locked }];
  });
}

/**
 * True when block `id` holds no visible title or text (#172), or is not on the board, which is
 * kept for the board to refuse by name.
 */
export function blankOrMissing(board: Board, id: string): boolean {
  const block = board.block(id);
  return block === undefined || (isBlankText(block.title) && isBlankText(block.text));
}

/**
 * What a lock command's description says about the two locks, so an agent picks the right one.
 */
export const NOT_A_HOLD =
  "Not the same as board.lock.acquire, which holds blocks for you for a short " +
  "time.";

/**
 * A point on the board, where a paste is centered.
 */
export const BOARD_POINT = object({ x: FIELDS.coordinate, y: FIELDS.coordinate });

/**
 * How far a duplicate may be put from its original, in board units on each axis.
 */
export const DUPLICATE_OFFSET = number({
  min: -2e9,
  max: 2e9,
  description: "Board units from the original",
});
