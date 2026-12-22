/**
 * @module
 *
 * The checks and writes of a block's place, frame options, links, flips, pictures, tables, tags and layers.
 */
import { LoroMap } from "loro-crdt";
import {
  BLOCK_TAGS,
  type BlockKind,
  BOARD_ID_PATTERN,
  FRAME_PRESETS,
  IMAGE_ASSET,
  type ImageAsset,
  isFramePreset,
  isStackKey,
  LAYER_ID,
  MAX_ROTATION_INPUT,
  normalizeRotation,
  readHref,
  STACK_KEY_RULE,
  STROKE_POINTS,
  type TableData,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import type { Block, BlockInput } from "./blocks/block.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { checkContentPointer } from "./blocks/contentPointer.ts";
import type { ContentPointer } from "@notorious/protocol/contentPointer";
import { type PlaceRect } from "./blockPlaces.ts";
import { checkTableData, storedTableOf, type TableRefusal } from "./tableStore.ts";
import { BoardError, type FlipFlags, type FrameOptions } from "./boardTypes.ts";
import { checkNumber } from "./boardConnectors.ts";

/**
 * A stacking key given from outside, or a refusal naming the field: `bad_z`.
 */
export function checkZ(value: unknown, what: string): string {
  if (!isStackKey(value)) throw new BoardError("bad_z", `${what}: ${STACK_KEY_RULE}`);
  return value;
}

/**
 * A frame's place in the order of frames given from outside (#139, ADR-0205): refused with
 * `bad_block` for a kind that does not frame, and `bad_z` for anything but a stacking key.
 */
export function checkFrameOrder(kind: string, value: unknown): string {
  const definition = blockDefinition(kind);
  if (definition?.fields.framing !== true) {
    const noun = definition?.noun.indefinite ?? "this block";
    throw new BoardError("bad_block", `frameOrder: ${noun} has no place in the order of frames`);
  }
  return checkZ(value, "frameOrder");
}

/**
 * A new block's fold (#550) and its place in the order of frames (#139), checked; null for no
 * place.
 */
export function checkPlacing(input: BlockInput): { folded: boolean; frameOrder: string | null } {
  const { frameOrder } = input;
  return {
    folded: checkFlag(input.folded, "folded", true),
    frameOrder: frameOrder === undefined ? null : checkFrameOrder(input.kind, frameOrder),
  };
}

/**
 * Writes a new block's fold and place in the order of frames, each only when it has one.
 */
export function writePlacing(
  block: LoroMap,
  placing: { readonly folded: boolean; readonly frameOrder: string | null },
): void {
  if (placing.folded) block.set("folded", true);
  if (placing.frameOrder !== null) block.set("frameOrder", placing.frameOrder);
}

/**
 * Refuses a target on a block whose kind links to no board, with `bad_block` naming the field.
 */
export function checkTargetKind(kind: BlockKind): void {
  if (blockDefinition(kind)?.fields.target !== true) {
    const noun = blockDefinition(kind)?.noun.indefinite ?? "this block";
    throw new BoardError("bad_block", `target: ${noun} links to no board`);
  }
}

/**
 * Refuses folding a block whose kind does not fold, with `bad_block` naming the kind (#1506).
 */
export function checkFolds(kind: BlockKind): void {
  const definition = blockDefinition(kind);
  if (definition?.fields.collapsible === true) return;
  const noun = definition?.noun.indefinite ?? "this block";
  throw new BoardError("bad_block", `collapsed: ${noun} does not fold`);
}

/**
 * A board link's target given from outside: a vault document id on a kind that takes one, or a
 * refusal naming the field, `bad_block`.
 */
export function checkTarget(kind: BlockKind, target: unknown): string {
  checkTargetKind(kind);
  if (typeof target !== "string" || !BOARD_ID_PATTERN.test(target)) {
    throw new BoardError("bad_block", "target: must be a board's 26 character document id");
  }
  return target;
}

/**
 * The frame options given from outside, checked: refused with `bad_block` naming the field on a
 * kind that takes none, or for a preset this build does not list (`A4`, `a4 `, a look-alike
 * letter), and `bad_number` for a flag that is not true or false (the text "true" included).
 * Fields not given are left out.
 */
export function checkFrameOptions(kind: BlockKind, options: FrameOptions): FrameOptions {
  const given = (["preset", "contentHidden", "clip"] as const).filter((field) =>
    Object.hasOwn(options, field) && options[field] !== undefined
  );
  if (given.length === 0) return {};
  const definition = blockDefinition(kind);
  if (definition?.fields.framing !== true) {
    const noun = definition?.noun.indefinite ?? "this block";
    throw new BoardError("bad_block", `${given[0]}: ${noun} has no frame options`);
  }
  const { preset, contentHidden, clip } = options;
  if (preset !== undefined && !isFramePreset(preset)) {
    throw new BoardError("bad_block", `preset: a frame's preset is ${FRAME_PRESETS.join(", ")}`);
  }
  for (const [field, value] of [["contentHidden", contentHidden], ["clip", clip]] as const) {
    if (value !== undefined && typeof value !== "boolean") {
      throw new BoardError("bad_number", `${field} must be true or false`);
    }
  }
  return {
    ...(preset === undefined ? {} : { preset }),
    ...(contentHidden === undefined ? {} : { contentHidden }),
    ...(clip === undefined ? {} : { clip }),
  };
}

/**
 * Writes checked frame options into a block's map. A default (`custom`, shown, not clipped) is
 * stored as no key, so a frame from before them and one set back read and store the same.
 */
export function writeFrameOptions(block: LoroMap, options: FrameOptions): void {
  if (options.preset !== undefined) {
    if (options.preset === "custom") block.delete("preset");
    else block.set("preset", options.preset);
  }
  for (const field of ["contentHidden", "clip"] as const) {
    const value = options[field];
    if (value === true) block.set(field, true);
    else if (value === false) block.delete(field);
  }
}

/**
 * A link given from outside (#226, ADR-0119), in the form `readHref` keeps: refused with
 * `bad_block` for anything a block may not link to.
 */
export function checkHref(href: unknown): string {
  const read = readHref(href);
  if (read === undefined) {
    throw new BoardError(
      "bad_block",
      "a link must be a web page, an email address or a block link",
    );
  }
  return read;
}

/**
 * A block's flag `name` given from outside, such as whether it is collapsed or folds (#550,
 * ADR-0139): refused with `bad_number` for anything but true or false, and false when `optional`
 * and left out.
 */
export function checkFlag(value: unknown, name: string, optional = false): boolean {
  if (optional && value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new BoardError("bad_number", `${name} must be true or false`);
  }
  return value;
}

/**
 * A new block's link (#226, #181): checked as `checkHref` checks it, null when none was given, and
 * refused with `bad_block` for a link card sent without the address it stands for (ADR-0120).
 */
export function checkNewHref(kind: BlockKind, href: unknown): string | null {
  if (href !== undefined) return checkHref(href);
  const definition = blockDefinition(kind);
  if (definition?.fields.linkCard !== true) return null;
  throw new BoardError("bad_block", `href: ${definition.noun.indefinite} needs its address`);
}

/**
 * A rotation given from outside, checked and turned into (-180, 180] (ADR-0104): refused with
 * `bad_block` naming the kind when it does not turn (a note, a sticky, a board link, a frame), and
 * with `bad_number` when it is no finite number within a million degrees (`NaN`, `Infinity`).
 */
export function checkRotation(kind: BlockKind, rotation: unknown): number {
  const definition = blockDefinition(kind);
  if (definition?.rotatable !== true) {
    const noun = definition?.noun.indefinite ?? "this block";
    throw new BoardError("bad_block", `rotation: ${noun} does not turn`);
  }
  const degrees = checkNumber(rotation, "rotation", -MAX_ROTATION_INPUT, MAX_ROTATION_INPUT);
  return normalizeRotation(degrees);
}

/**
 * The two flags a flip sets (#163, ADR-0218): mirrored left to right, and top to bottom.
 */
const FLIP_FIELDS = Object.freeze(["flipX", "flipY"] as const);

/**
 * Flip flags given from outside, checked (#163, ADR-0218): refused with `bad_block` naming the
 * kind when either is sent for a kind that does not flip (a sticky, a note, a frame, a text
 * block), false included, so an agent learns the rule the first time; and with `bad_number` for a
 * flag that is not true or false. A flag left out stays left out.
 */
export function checkFlips(
  kind: BlockKind,
  input: { readonly flipX?: unknown; readonly flipY?: unknown },
): FlipFlags {
  const given = FLIP_FIELDS.filter((field) =>
    Object.hasOwn(input, field) && input[field] !== undefined
  );
  const [first] = given;
  if (first === undefined) return {};
  const definition = blockDefinition(kind);
  if (definition?.flips !== true) {
    const noun = definition?.noun.indefinite ?? "this block";
    throw new BoardError("bad_block", `${first}: ${noun} does not flip`);
  }
  const flags: { flipX?: boolean; flipY?: boolean } = {};
  for (const field of given) flags[field] = checkFlag(input[field], field);
  return flags;
}

/**
 * Writes checked flip flags into a block's map: true is stored, false takes the key away, so a
 * block never flipped and one flipped back store the same; a flag left out is not touched.
 */
export function writeFlips(block: LoroMap, flags: FlipFlags): void {
  for (const field of FLIP_FIELDS) {
    const value = flags[field];
    if (value === true) block.set(field, true);
    else if (value === false && block.get(field) !== undefined) block.delete(field);
  }
}

/**
 * How a new block is turned and mirrored, checked: its rotation (ADR-0104), 0 when left out, and
 * its flips (ADR-0218).
 */
export function checkOrientation(input: BlockInput): { rotation: number; flips: FlipFlags } {
  const rotation = input.rotation === undefined ? 0 : checkRotation(input.kind, input.rotation);
  return { rotation, flips: checkFlips(input.kind, input) };
}

/**
 * Writes a new block's rotation and flips. A new block has nothing to take back, so an unturned,
 * unflipped one writes nothing: one operation fewer for every block added, read in and sent to
 * every replica (#192).
 */
export function writeOrientation(
  block: LoroMap,
  orientation: { readonly rotation: number; readonly flips: FlipFlags },
): void {
  if (orientation.rotation !== 0) writeRotation(block, orientation.rotation);
  writeFlips(block, orientation.flips);
}

/**
 * A stroke's points given from outside, checked (ADR-0106): refused with `bad_block` naming the kind
 * for a kind not drawn from points, or a stroke sent without them, and with `bad_number` for a list
 * that is not x, y and pressure for each of 1 to 10,000 points within reach of its block. Null for
 * a kind that holds none.
 */
export function checkPoints(kind: BlockKind, points: unknown): number[] | null {
  const definition = blockDefinition(kind);
  const noun = definition?.noun.indefinite ?? "this block";
  if (definition?.fields.points !== true) {
    if (points === undefined) return null;
    throw new BoardError("bad_block", `points: ${noun} is not drawn from points`);
  }
  if (points === undefined) throw new BoardError("bad_block", `points: ${noun} needs its points`);
  const read = check(STROKE_POINTS, points);
  if (!read.ok) throw new BoardError("bad_number", `points ${read.problem.message}`);
  return [...read.value];
}

/**
 * An image's picture given from outside, checked (ADR-0117): refused with `bad_block` naming the
 * kind for a kind that shows no picture, an image sent without one, or a picture that is not a blob
 * name and a size in pixels. Null for a kind that holds none.
 */
export function checkImage(kind: BlockKind, image: unknown): ImageAsset | null {
  const definition = blockDefinition(kind);
  const noun = definition?.noun.indefinite ?? "this block";
  if (definition?.fields.image !== true) {
    if (image === undefined) return null;
    throw new BoardError("bad_block", `image: ${noun} shows no picture`);
  }
  if (image === undefined) throw new BoardError("bad_block", `image: ${noun} needs its picture`);
  const read = check(IMAGE_ASSET, image);
  if (!read.ok) {
    const where = read.problem.path.replace(/^value/, "image");
    throw new BoardError("bad_block", `${where} ${read.problem.message}`);
  }
  return { ...read.value };
}

/**
 * A heavy block's pointer given from outside, checked (ADR-0404 §2): refused with `bad_block` for
 * a kind that holds no content document or a value that is not exactly `{ asset }`. Null for none.
 */
export function checkContent(kind: BlockKind, content: unknown): ContentPointer | null {
  const checked = checkContentPointer(kind, content);
  if ("refused" in checked) throw new BoardError("bad_block", checked.refused);
  return checked.pointer;
}

/**
 * How a table's writes refuse: with the board's own error (ADR-0331).
 */
export const TABLE_REFUSAL: TableRefusal = (
  problem: "missing" | "bad_block",
  message: string,
): BoardError => new BoardError(problem, message);

/**
 * The table data a new block of `kind` holds, checked whole (#1250, ADR-0331): null for a kind
 * that holds no table and is given none, or a table given none, which starts empty. Refused with
 * `bad_block` for table data on another kind or data that does not read, and `missing` for a
 * cell or a view naming a column the table does not have.
 */
export function checkNewTable(kind: BlockKind, table: unknown): TableData | null {
  const definition = blockDefinition(kind);
  if (definition?.fields.table !== true) {
    if (table === undefined) return null;
    const noun = definition?.noun.indefinite ?? "this block";
    throw new BoardError("bad_block", `table: ${noun} holds no table`);
  }
  return table === undefined ? null : checkTableData(table, TABLE_REFUSAL);
}

/**
 * A block read with its table's data when its kind holds one (ADR-0331), read from the same
 * plain value as the rest of it.
 */
export function withTable(block: Block, json: unknown): Block {
  if (blockDefinition(block.kind)?.fields.table !== true) return block;
  return { ...block, table: storedTableOf(json) };
}

/**
 * Refuses tags on a kind that takes none with `bad_block` naming the kind.
 */
export function refuseUntagged(kind: BlockKind): void {
  const definition = blockDefinition(kind);
  if (definition?.fields.tags === true) return;
  const noun = definition?.noun.indefinite ?? "this block";
  throw new BoardError("bad_block", `tags: ${noun} takes no tags`);
}

/**
 * A new block's tags given from outside, checked (ADR-0123): refused with `bad_block` for a kind
 * that takes no tags and `bad_id` for a list that is not at most eight tag ids, none twice. The
 * ids need not be the board's: a block put back by an undo keeps a tag removed since, which reads
 * as none until the tag comes back.
 */
export function checkBlockTags(kind: BlockKind, tags: unknown): string[] {
  if (tags === undefined) return [];
  refuseUntagged(kind);
  const read = check(BLOCK_TAGS, tags, "tags");
  if (!read.ok) throw new BoardError("bad_id", `${read.problem.path} ${read.problem.message}`);
  return [...read.value];
}

/**
 * A layer id given from outside, checked (ADR-0134): refused with `bad_id` for one that is not an
 * id. The id need not be one of the board's: a block put back by an undo keeps a layer removed
 * since, which reads as Default until the layer comes back.
 */
export function checkLayerId(layer: unknown): string {
  const read = check(LAYER_ID, layer, "layer");
  if (!read.ok) throw new BoardError("bad_id", `${read.problem.path} ${read.problem.message}`);
  return read.value;
}

/**
 * Writes a checked rotation into a block's map: 0 is stored as no key, so a block never turned and
 * one turned back read and store the same.
 */
export function writeRotation(block: LoroMap, rotation: number): void {
  if (rotation === 0) block.delete("rotation");
  else block.set("rotation", rotation);
}

/**
 * Whether two rectangles share any point, a flat one (a level connector) included.
 */
export function boxesMeet(first: PlaceRect, second: PlaceRect): boolean {
  return first.x <= second.x + second.w && second.x <= first.x + first.w &&
    first.y <= second.y + second.h && second.y <= first.y + first.h;
}
