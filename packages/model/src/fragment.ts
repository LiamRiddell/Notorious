/**
 * @module
 * The board fragment (#224, ADR-0066): blocks and the connectors between them, cut loose from
 * their board, as a copy carries them. It is a versioned interchange format of its own, beside
 * the board's file format: `{ format: "notorious.fragment", vault: 3, version, origin, blocks,
 * connectors }` (the current version is `FRAGMENT_VERSION`, written nowhere else by hand), where
 * every parent a block names and both ends of every connector are blocks of the fragment, so the
 * fragment means the same on any board. A copy of lines alone holds no blocks and lines whose
 * ends are all free, where they were drawn (`lineFragment.ts`, ADR-0447).
 *
 * `fragmentOf` makes one from the blocks a person or an agent named, taking a frame's contents
 * at any depth and the connectors whose two ends are both copied. `readFragment` reads one from
 * outside (the clipboard, an agent's call) and checks the whole of it before anything is written:
 * its shape, its limits, the text a board accepts and that frames never hold each other in a
 * loop. A fragment from a newer Notorious is refused by name, `newer_fragment`, and one from a
 * Notorious before vault format 3 as `older_fragment`.
 *
 * This file never reaches the CRDT, so the page reads and makes fragments too (the clipboard).
 *
 * ```mermaid
 * flowchart LR
 *   BOARD["A board's blocks"] -->|"fragmentOf: contents, connectors inside"| FRAGMENT["Fragment, vault 3"]
 *   FRAGMENT -->|"clipboard, an agent"| OUTSIDE["Outside"]
 *   OUTSIDE -->|"readFragment: shape, limits, text, loops"| READ["Fragment, checked"]
 *   READ -->|"copies.ts: new ids, placed"| EDITS["Board edits, one change"]
 * ```
 */
import { hasLoneSurrogate } from "@notorious/common";
import { copyTable } from "./blocks/tableValues.ts";
import {
  BLOCK_KINDS,
  BLOCK_REACTIONS,
  BLOCK_STYLE,
  BLOCK_TAGS,
  BOARD_ID_PATTERN,
  boolean,
  CONNECTOR_ANCHOR,
  CONNECTOR_LABELS,
  CONNECTOR_STYLE,
  CONNECTOR_WAYPOINTS,
  type ConnectorLabel,
  type ConnectorTarget,
  constant,
  FORMAT_VERSIONS,
  FRAME_PRESET,
  FREE_END,
  HREF,
  IMAGE_ASSET,
  type Infer,
  ITEM_ID_PATTERN,
  LAYER_ID,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  readHref,
  ROTATION_VIEW,
  STROKE_POINTS,
  TABLE_DATA,
  text,
  TEXT_LINES,
  TEXT_MARKS,
  union,
  type Waypoint,
} from "@notorious/protocol";
import { CONTENT_POINTER } from "@notorious/protocol/contentPointer";
import { check, ownField } from "@notorious/validation";
import type { Block } from "./blocks/block.ts";
import { blockDefinition, holdsBlocks } from "./blocks/registry.ts";
import { textLimitOf } from "./textLimit.ts";
import { checkStyle } from "./blocks/style.ts";
import { checkLines, checkMarks, type RichTextRule } from "./blocks/textMarks.ts";
import { drawOrder } from "./blocks/stackOrder.ts";
import { isLineColor, isPlainStyle } from "./blocks/connectorStyle.ts";
import { MAX_COORDINATE, MAX_FRAME_DEPTH, MAX_SIZE, MAX_TEXT, MAX_TITLE } from "./limits.ts";

/**
 * What every fragment's `format` says.
 */
export const FRAGMENT_FORMAT = "notorious.fragment";

/**
 * The fragment version this build writes and reads. A fragment of a later version is refused by
 * name. Vault format 3 started it again at 1 (ADR-0404 §1): a fragment of version 1 holds every
 * block and field `docs/architecture/vault-format.md` describes today, and no fragment an earlier
 * build made is read (`FRAGMENT_VAULT_FORMAT`).
 */
export const FRAGMENT_VERSION = FORMAT_VERSIONS.fragment;

/**
 * The vault format whose shapes a fragment holds, carried as its `vault` and read before anything
 * else (ADR-0404 §1). A fragment with none, or a lower one, was made by a build before vault format
 * 3, whose version numbers this build's started again from, so it is refused by name rather than
 * read as a fragment of the same number; one with a higher one is from a newer Notorious.
 */
export const FRAGMENT_VAULT_FORMAT = 3;

/**
 * The most stroke point numbers one fragment holds in all: a hundred full drawings, so a copy of
 * many drawings still fits the clipboard.
 */
export const MAX_FRAGMENT_POINTS = 3_000_000;

/**
 * The most blocks one fragment holds.
 */
export const MAX_FRAGMENT_BLOCKS = 5_000;

/**
 * The most reactors, counted once under each emoji of each block, one fragment holds in all
 * (#894): 5,000 blocks of 20 reactions each. A copy past it is refused as too large, so a hostile
 * clipboard cannot make a paste carry millions of names.
 */
export const MAX_FRAGMENT_REACTORS = 100_000;

/**
 * The most connectors one fragment holds.
 */
export const MAX_FRAGMENT_CONNECTORS = 10_000;

/**
 * The most characters of titles, text and labels one fragment holds in all: ten million, about
 * 10 MB of plain text.
 */
export const MAX_FRAGMENT_TEXT = 10 * 1024 * 1024;

/**
 * What a person reads when a fragment came from a newer Notorious.
 */
export const NEWER_FRAGMENT_MESSAGE = "Copied from a newer Notorious; update to paste this.";

/**
 * What a person reads when a fragment came from a Notorious before vault format 3. It says what is
 * true: this build cannot read the copy, and copying again from a board this build opened can.
 */
export const OLDER_FRAGMENT_MESSAGE =
  "Copied from an earlier Notorious, which this version cannot paste. Copy it again from a board opened in this version.";

/**
 * A block or connector id inside a fragment.
 */
const ID = text({ max: 64, pattern: ITEM_ID_PATTERN });

/**
 * A position on the board.
 */
const COORDINATE = number({ min: -MAX_COORDINATE, max: MAX_COORDINATE });

/**
 * A block's width or height.
 */
const SIZE = number({ min: 1, max: MAX_SIZE });

/**
 * One block of a fragment: every field a block has, its parent naming another block of the
 * fragment or null.
 */
const FRAGMENT_BLOCK = object({
  id: ID,
  kind: oneOf(BLOCK_KINDS),
  x: COORDINATE,
  y: COORDINATE,
  w: SIZE,
  h: SIZE,
  title: text({ max: MAX_TITLE }),
  text: text({ max: MAX_TEXT }),
  parent: nullable(ID),
  collapsed: boolean(),
  style: BLOCK_STYLE,
  /**
   * The board a board link points at (ADR-0072), so a copy links to the same board. A card
   * pasted into another vault reads `missing`.
   */
  target: optional(text({ max: 26, pattern: BOARD_ID_PATTERN })),
  /**
   * A frame's preset, hidden content and clipping (ADR-0090), so a copy keeps its format. Left out
   * for every other kind.
   */
  preset: optional(FRAME_PRESET),
  contentHidden: optional(boolean()),
  clip: optional(boolean()),
  /**
   * How far it is turned (ADR-0104), so a copy keeps its angle. Left out when it is not turned.
   */
  rotation: optional(ROTATION_VIEW),
  /**
   * Whether it is mirrored left to right and top to bottom (ADR-0218), so a copy keeps its flips.
   * Each left out when it is not.
   */
  flipX: optional(boolean()),
  flipY: optional(boolean()),
  /**
   * What it links to (#226, ADR-0119), so a copy keeps its link. Left out when it links nowhere.
   */
  href: optional(HREF),
  /**
   * A drawing's points (ADR-0106), so a copy draws the same line. Only a stroke has them.
   */
  points: optional(STROKE_POINTS),
  /**
   * An image's picture (ADR-0117), so a copy shows the same picture. Only an image has one.
   */
  image: optional(IMAGE_ASSET),
  /**
   * A table's columns, rows and view (ADR-0331), so a copy holds the same table. Only a table has
   * them.
   */
  table: optional(TABLE_DATA),
  /**
   * A pointed block's reference to its content document (#1674, ADR-0438): the asset it showed
   * when it was copied, in the vault named by `origin.board`. It is a reference, never the content:
   * a paste makes a new document from the source's value and points the copy at that one, so a
   * copy and its source change apart. A plain paste, which has no new document to give, adds the
   * block pointing at nothing.
   */
  content: optional(CONTENT_POINTER),
  /**
   * The marks over its text and its lines' list format (ADR-0121), so a copy keeps its bold, its
   * links and its lists. Only a kind that takes rich text has them.
   */
  marks: optional(TEXT_MARKS),
  lines: optional(TEXT_LINES),
  /**
   * The ids of the board's tags it carries (ADR-0123), so a copy on the same board carries the
   * same tags. Only a kind that takes tags.
   */
  tags: optional(BLOCK_TAGS),
  /**
   * The id of the layer it is on (ADR-0134), so a copy on a board with that layer goes on it.
   */
  layer: optional(LAYER_ID),
  /**
   * True when it folds away what it leads to (ADR-0139), so a copy with its flow stays folded.
   * Left out when it shows them.
   */
  folded: optional(constant(true)),
  /**
   * The emoji people reacted with and who chose each (#894, ADR-0184), as the block held them
   * when it was copied. What a paste does with them is the board's to decide, never the
   * fragment's: see `copyOperations`. Left out when nobody reacted.
   */
  reactions: optional(BLOCK_REACTIONS),
});

/**
 * One connector of a fragment: each end a block of the fragment, or a free end's point on the
 * board where it was copied (ADR-0089), moved with the blocks when pasted.
 */
const FRAGMENT_CONNECTOR = object({
  id: ID,
  from: union([ID, FREE_END]),
  to: union([ID, FREE_END]),
  /**
   * The text of its first label; a paste reads `labels` when there are some.
   */
  label: text({ max: MAX_TITLE }),
  /**
   * Its labels along the line (ADR-0176); left out when it has none.
   */
  labels: optional(CONNECTOR_LABELS),
  /**
   * The points its line bends through (ADR-0198), moved with the blocks when pasted; left out when
   * it has none.
   */
  waypoints: optional(CONNECTOR_WAYPOINTS),
  /**
   * Where each end attaches (ADR-0083); left out for `auto`.
   */
  fromAnchor: optional(CONNECTOR_ANCHOR),
  toAnchor: optional(CONNECTOR_ANCHOR),
  /**
   * How it is drawn (ADR-0100); left out when it sets no field.
   */
  style: optional(CONNECTOR_STYLE),
});

/**
 * Where a fragment was copied from: the board, when it is known, the bounds of its blocks, and
 * the top left corner of the frame its top-level blocks sat in, when they all sat in one, so a
 * paste into a selected frame lands at the same offset from that frame's corner (the reference
 * whiteboard's rule).
 */
const FRAGMENT_ORIGIN = object({
  board: nullable(text({ max: 26, pattern: BOARD_ID_PATTERN })),
  bounds: object({
    x: COORDINATE,
    y: COORDINATE,
    w: number({ min: 0, max: 2 * MAX_COORDINATE + MAX_SIZE }),
    h: number({ min: 0, max: 2 * MAX_COORDINATE + MAX_SIZE }),
  }),
  frame: optional(nullable(object({ x: COORDINATE, y: COORDINATE }))),
});

/**
 * A board fragment, read from outside. The version is any whole number here so a later one is
 * refused by name rather than as a shape this build does not know.
 */
export const BOARD_FRAGMENT = object({
  format: constant(FRAGMENT_FORMAT, "Always notorious.fragment"),
  vault: constant(FRAGMENT_VAULT_FORMAT, "Always 3, the vault format the fragment's shapes are"),
  version: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  origin: FRAGMENT_ORIGIN,
  /**
   * None for a copy of lines alone (ADR-0447), whose lines then have only free ends.
   */
  blocks: list(FRAGMENT_BLOCK, { max: MAX_FRAGMENT_BLOCKS }),
  connectors: list(FRAGMENT_CONNECTOR, { max: MAX_FRAGMENT_CONNECTORS }),
});

/**
 * A board fragment.
 */
export type BoardFragment = Infer<typeof BOARD_FRAGMENT>;

/**
 * One block of a fragment.
 */
export type FragmentBlock = BoardFragment["blocks"][number];

/**
 * One connector of a fragment.
 */
export type FragmentConnector = BoardFragment["connectors"][number];

/**
 * A connector as a fragment is made from: its labels may be a list read only, which the fragment
 * copies (ADR-0176).
 */
export type SourceConnector = Omit<FragmentConnector, "labels" | "waypoints"> & {
  readonly labels?: readonly ConnectorLabel[];
  readonly waypoints?: readonly Waypoint[];
};

/**
 * Why a fragment could not be read or made: `invalid` for a shape or a rule it breaks,
 * `too_large` past a limit, `bad_style` for a style its block's kind does not take, `bad_block`
 * for a target on a block whose kind links to no board,
 * `newer_fragment` for one from a later Notorious, `older_fragment` for one from a Notorious before
 * vault format 3, `missing` for a block named that is not on the board.
 */
export type FragmentProblemCode =
  | "invalid"
  | "too_large"
  | "bad_style"
  | "bad_block"
  | "newer_fragment"
  | "older_fragment"
  | "missing";

/**
 * A fragment, or why there is none, with a message a person or an agent can act on.
 */
export type FragmentResult =
  | { readonly ok: true; readonly fragment: BoardFragment }
  | { readonly ok: false; readonly code: FragmentProblemCode; readonly message: string };

/**
 * What a fragment is made from: the board's blocks, read one at a time, what frames hold, and
 * the connectors among a set of blocks. The board actor gives the board itself; the page gives
 * the board as its subscription last sent it.
 */
export interface FragmentSource {
  block(id: string): Block | undefined;
  /**
   * The blocks `ids` contain at any depth, the named ones left out.
   */
  descendantsOf(ids: readonly string[]): readonly string[];
  /**
   * The connectors among `ids`: those with at least one end on a block, and every such end on a
   * block of `ids` (`isAmong`).
   */
  connectorsAmong(ids: ReadonlySet<string>): readonly SourceConnector[];
}

/**
 * Whether a connector goes with a set of blocks: it attaches to at least one block, and every
 * block it attaches to is in `ids`. A line with both ends free goes with no blocks.
 */
export function isAmong(
  connector: { readonly from: ConnectorTarget; readonly to: ConnectorTarget },
  ids: ReadonlySet<string>,
): boolean {
  const blocks = [connector.from, connector.to].filter((end) => typeof end === "string");
  return blocks.length > 0 && blocks.every((block) => ids.has(block));
}

/**
 * A refusal of `code` with `message`.
 */
function problem(code: FragmentProblemCode, message: string): FragmentResult {
  return { ok: false, code, message };
}

/**
 * The bounds of rectangles, or an empty one at the origin for none.
 */
export function boundsOfBlocks(
  blocks: readonly {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  }[],
): BoardFragment["origin"]["bounds"] {
  if (blocks.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const block of blocks) {
    left = Math.min(left, block.x);
    top = Math.min(top, block.y);
    right = Math.max(right, block.x + block.w);
    bottom = Math.max(bottom, block.y + block.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Blocks with every parent before the blocks it holds, keeping the order otherwise: what adding
 * them one by one needs. A block whose parent never comes keeps its place at the end.
 */
export function parentsFirst<Item extends { readonly id: string; readonly parent: string | null }>(
  blocks: readonly Item[],
): Item[] {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const placed = new Set<string>();
  const ordered: Item[] = [];
  const place = (block: Item, depth: number): void => {
    if (placed.has(block.id) || depth > MAX_FRAME_DEPTH + 1) return;
    const parent = block.parent === null ? undefined : byId.get(block.parent);
    if (parent !== undefined && parent.id !== block.id) place(parent, depth + 1);
    if (placed.has(block.id)) return;
    placed.add(block.id);
    ordered.push(block);
  };
  for (const block of blocks) place(block, 0);
  return ordered;
}

/**
 * The fragment for blocks `ids` of a board: each block, everything its frames hold at any depth,
 * and every connector whose two ends are both among them. A parent outside the copy is dropped,
 * so the copy's top-level blocks sit on the board. Refused when a block named is not on the
 * board, or when the copy holds more than MAX_FRAGMENT_BLOCKS blocks.
 */
export function fragmentOf(
  given: FragmentSource,
  ids: readonly string[],
  board: string | null,
): FragmentResult {
  const source = readingOnce(given);
  const named = [...new Set(ids)];
  if (named.length === 0) return problem("invalid", "name at least one block to copy");
  for (const id of named) {
    if (source.block(id) === undefined) return problem("missing", `no block ${id}`);
  }
  const all = [...named, ...source.descendantsOf(named)];
  if (all.length > MAX_FRAGMENT_BLOCKS) {
    return problem("too_large", `a copy holds at most ${MAX_FRAGMENT_BLOCKS} blocks`);
  }
  const inside = new Set(all);
  const read = all.flatMap((id) => {
    const block = source.block(id);
    return block === undefined ? [] : [block];
  });
  // The blocks go in the order they draw, the lowest first, so a paste adds them in that order
  // and each lands above the last: the copies keep their stacking among themselves (#187).
  const byId = new Map(read.map((block) => [block.id, block]));
  const blocks = drawOrder(read).flatMap((id): FragmentBlock[] => {
    const block = byId.get(id);
    return block === undefined ? [] : [fragmentBlock(block, inside)];
  });
  const connectors = source.connectorsAmong(inside).map(fragmentConnector);
  const fragment: BoardFragment = {
    format: FRAGMENT_FORMAT,
    vault: FRAGMENT_VAULT_FORMAT,
    version: FRAGMENT_VERSION,
    origin: { board, bounds: boundsOfBlocks(blocks), frame: sharedFrame(source, named, inside) },
    blocks: parentsFirst(blocks),
    connectors,
  };
  return { ok: true, fragment };
}

/**
 * A connector as a fragment holds it, every field copied by value. An `auto` end is left out, so
 * a fragment of connectors drawn before anchors reads as before.
 */
export function fragmentConnector(connector: SourceConnector): FragmentConnector {
  return {
    id: connector.id,
    from: connector.from,
    to: connector.to,
    label: connector.label,
    ...(connector.labels === undefined || connector.labels.length === 0
      ? {}
      : { labels: connector.labels.map((each) => ({ ...each })) }),
    ...(connector.waypoints === undefined || connector.waypoints.length === 0
      ? {}
      : { waypoints: connector.waypoints.map((each) => ({ ...each })) }),
    ...(connector.fromAnchor === undefined || connector.fromAnchor === "auto"
      ? {}
      : { fromAnchor: connector.fromAnchor }),
    ...(connector.toAnchor === undefined || connector.toAnchor === "auto"
      ? {}
      : { toAnchor: connector.toAnchor }),
    ...(isPlainStyle(connector.style) ? {} : { style: { ...connector.style } }),
  };
}

/**
 * A block as a fragment holds it. Every field the block has is copied, so a field a kind adds
 * later travels too; only its parent is cut where it leaves the copy (`inside` names the blocks
 * copied), and its stacking key stays with the board it is in, as its lock does: a copy of a
 * locked block is unlocked (#132), and as its author does not travel: whoever pastes the copy is
 * the author of what they paste (#206). Its `created` and `edited` stamps stay behind the same way
 * (#227): a pasted copy is made, and changed, by whoever pastes it, at the time they paste. Its vote count stays behind too (#1010): a copy has received no dots. Its reactions travel as data (#894, ADR-0184), but a paste
 * writes only those the board can vouch for, so a fragment never makes anyone react. A frame's
 * place in the order of frames stays with its board too (#139): a pasted frame comes after every
 * frame with a place.
 */
function fragmentBlock(block: Block, inside: ReadonlySet<string>): FragmentBlock {
  const {
    z: _z,
    locked: _locked,
    lockedBy: _lockedBy,
    author: _author,
    created: _created,
    edited: _edited,
    votes: _votes,
    frameOrder: _frameOrder,
    points,
    image,
    table,
    marks,
    lines,
    tags,
    reactions,
    ...fields
  } = block;
  // The parent is kept only when it is copied too; every other field is copied by value.
  const parent = block.parent !== null && inside.has(block.parent) ? block.parent : null;
  return {
    ...fields,
    parent,
    style: { ...block.style },
    ...(points === undefined ? {} : { points: [...points] }),
    ...(image === undefined ? {} : { image: { ...image } }),
    ...(table === undefined ? {} : { table: copyTable(table) }),
    ...(marks === undefined ? {} : { marks: marks.map((mark) => ({ ...mark })) }),
    ...(lines === undefined ? {} : { lines: lines.map((line) => ({ ...line })) }),
    ...(tags === undefined ? {} : { tags: [...tags] }),
    ...(reactions === undefined || reactions.length === 0 ? {} : {
      reactions: reactions.map((each) => ({
        emoji: each.emoji,
        by: each.by.map((by) => ({ ...by })),
      })),
    }),
  };
}

/**
 * `source` reading each block at most once: a copy asks for a block several times (is it there,
 * what is it, which frame holds it), and reading one from the board costs a trip into the CRDT.
 */
function readingOnce(source: FragmentSource): FragmentSource {
  const read = new Map<string, Block | undefined>();
  return {
    ...source,
    block: (id) => {
      if (read.has(id)) return read.get(id);
      const block = source.block(id);
      read.set(id, block);
      return block;
    },
  };
}

/**
 * The top left corner of the one frame every top-level block of a copy sat in, or null when they
 * sat in none or in different ones.
 */
function sharedFrame(
  source: FragmentSource,
  named: readonly string[],
  inside: ReadonlySet<string>,
): { readonly x: number; readonly y: number } | null {
  const parents = new Set<string | null>();
  for (const id of named) {
    const parent = source.block(id)?.parent ?? null;
    // A block inside another copied block is not a top-level one.
    if (parent === null || !inside.has(parent)) parents.add(parent);
  }
  const [only] = parents;
  const frame = parents.size === 1 && typeof only === "string" ? source.block(only) : undefined;
  return frame === undefined ? null : { x: frame.x, y: frame.y };
}

/**
 * A fragment source over plain blocks and connectors, as a read answers them or the page holds
 * them.
 */
export function plainFragmentSource(
  blocks: readonly Block[],
  connectors: readonly SourceConnector[],
): FragmentSource {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const children = new Map<string, string[]>();
  for (const block of blocks) {
    if (block.parent === null) continue;
    const listed = children.get(block.parent);
    if (listed === undefined) children.set(block.parent, [block.id]);
    else listed.push(block.id);
  }
  return {
    block: (id) => byId.get(id),
    descendantsOf: (ids) => {
      // Breadth first, so a frame comes before what it holds; each block once.
      const seen = new Set(ids);
      const found: string[] = [];
      const queue = [...seen];
      for (let at = 0; at < queue.length; at++) {
        for (const child of children.get(queue[at] ?? "") ?? []) {
          if (seen.has(child)) continue;
          seen.add(child);
          found.push(child);
          queue.push(child);
        }
      }
      return found;
    },
    connectorsAmong: (ids) => connectors.filter((connector) => isAmong(connector, ids)),
  };
}

/**
 * The refusal of a fragment from another generation of Notorious, read before its shape: its
 * `vault` first, since a fragment made before vault format 3 carries a version number this build's
 * started again from, and then its `version`. A later one may carry fields this build does not
 * know, and the person should hear that it is newer or older, not that it is broken. Null for a
 * value that is no fragment (the full read names it) or one of this build's generation.
 */
function fragmentGeneration(value: unknown): FragmentResult | null {
  if (ownField(value, "format") !== FRAGMENT_FORMAT) return null;
  const vault = ownField(value, "vault");
  if (typeof vault === "number" && Number.isSafeInteger(vault) && vault > FRAGMENT_VAULT_FORMAT) {
    return problem("newer_fragment", NEWER_FRAGMENT_MESSAGE);
  }
  if (vault !== FRAGMENT_VAULT_FORMAT) return problem("older_fragment", OLDER_FRAGMENT_MESSAGE);
  const version = ownField(value, "version");
  if (typeof version === "number" && Number.isSafeInteger(version) && version > FRAGMENT_VERSION) {
    return problem("newer_fragment", NEWER_FRAGMENT_MESSAGE);
  }
  return null;
}

/**
 * Reads a fragment from outside, or answers why it cannot be pasted. The whole fragment is
 * checked before anything is written: its shape, field by field with nothing unknown; a later
 * version, refused by name; each id once; titles and text free of broken characters and within
 * MAX_FRAGMENT_TEXT in all; each block's style one its kind takes; and every parent a frame of the
 * fragment, never in a loop. A connector with an end outside the fragment is left out.
 */
export function readFragment(value: unknown): FragmentResult {
  const generation = fragmentGeneration(value);
  if (generation !== null) return generation;
  const read = check(BOARD_FRAGMENT, value, "fragment");
  if (!read.ok) {
    const code = read.problem.tooLarge === true ? "too_large" : "invalid";
    return problem(code, `${read.problem.path}: ${read.problem.message}`);
  }
  const fragment = read.value;
  const refused = blocksProblem(fragment.blocks) ?? parentsProblem(fragment.blocks);
  if (refused !== null) return refused;
  // Connectors with an end on a block outside the fragment, or none on a block, and ids seen
  // twice, are left out; a copy of lines alone keeps the lines with every end free (ADR-0447).
  const ids = new Set(fragment.blocks.map((block) => block.id));
  const alone = fragment.blocks.length === 0;
  const seen = new Set<string>();
  const connectors = fragment.connectors.filter((connector) => {
    const goes = alone ? isFreeLine(connector) : isAmong(connector, ids);
    const keep = goes && !seen.has(connector.id);
    seen.add(connector.id);
    return keep;
  }).map(withLineColor);
  if (connectors.length === 0 && alone) {
    return problem("invalid", "fragment: a copy holds at least one block or one line");
  }
  return { ok: true, fragment: { ...fragment, connectors } };
}

/**
 * Whether a connector has no end on a block: a line a copy of lines alone holds.
 */
export function isFreeLine(
  connector: { readonly from: ConnectorTarget; readonly to: ConnectorTarget },
): boolean {
  return typeof connector.from !== "string" && typeof connector.to !== "string";
}

/**
 * A connector whose color names no color a line takes (a color a newer build added) loses it, and
 * draws in its default color, rather than refusing the paste.
 */
function withLineColor(connector: FragmentConnector): FragmentConnector {
  const color = connector.style?.color;
  if (color === undefined || isLineColor(color)) return connector;
  const { color: _color, ...style } = connector.style ?? {};
  return { ...connector, style };
}

/**
 * How many characters a table's cells hold, 0 for a block that holds no table.
 */
function tableCharacters(table: FragmentBlock["table"]): number {
  let total = 0;
  for (const row of table?.rows ?? []) {
    for (const cell of Object.values(row.cells)) total += cell.length;
  }
  return total;
}

/**
 * The first problem with a fragment's blocks on their own: an id twice, a broken character, more
 * text than its kind holds, a style its kind does not take, or more text in all than
 * MAX_FRAGMENT_TEXT.
 Null when there is
 * none.
 */
function blocksProblem(blocks: readonly FragmentBlock[]): FragmentResult | null {
  const ids = new Set<string>();
  let characters = 0;
  let points = 0;
  let reactors = 0;
  for (const [index, block] of blocks.entries()) {
    const path = `fragment.blocks[${index}]`;
    if (ids.has(block.id)) return problem("invalid", `${path}.id: ${block.id} is there twice`);
    ids.add(block.id);
    const text = textProblem(block, path);
    if (text !== null) return text;
    // A table's cells count with its title and text (ADR-0331).
    characters += block.title.length + block.text.length + tableCharacters(block.table);
    if (characters > MAX_FRAGMENT_TEXT) {
      return problem("too_large", `a fragment holds at most ${MAX_FRAGMENT_TEXT} characters`);
    }
    points += block.points?.length ?? 0;
    if (points > MAX_FRAGMENT_POINTS) {
      return problem("too_large", `a fragment holds at most ${MAX_FRAGMENT_POINTS} point numbers`);
    }
    // Every reactor named under every emoji counts, so a hostile clipboard cannot carry millions.
    for (const reaction of block.reactions ?? []) reactors += reaction.by.length;
    if (reactors > MAX_FRAGMENT_REACTORS) {
      return problem("too_large", `a fragment holds at most ${MAX_FRAGMENT_REACTORS} reactions`);
    }
    const kind = kindProblem(block, path);
    if (kind !== null) return kind;
  }
  return null;
}

/**
 * A block's fields its kind does not take: a style field or value, a target on a kind that links
 * to no board, a frame's options (ADR-0090) on a kind that is no frame, a rotation on a kind
 * that does not turn (ADR-0104) or a flip on a kind that does not flip (ADR-0218), points on a
 * kind not drawn from them or a drawing without them (ADR-0106), a picture on a kind that shows
 * none or an image without one (ADR-0117), and a link card without its address (ADR-0120). Null when
 * its kind takes them all.
 */
function kindProblem(block: FragmentBlock, path: string): FragmentResult | null {
  const definition = blockDefinition(block.kind);
  const style = definition === undefined ? null : checkStyle(definition, block.style);
  if (style !== null) return problem("bad_style", `${path}.style: ${style.message}`);
  if (block.target !== undefined && definition?.fields.target !== true) {
    return problem("bad_block", `${path}.target: ${block.kind} links to no board`);
  }
  const framing = ["preset", "contentHidden", "clip"].find((field) =>
    Reflect.get(block, field) !== undefined
  );
  if (framing !== undefined && definition?.fields.framing !== true) {
    return problem("bad_block", `${path}.${framing}: ${block.kind} has no frame options`);
  }
  if (block.rotation !== undefined && definition?.rotatable !== true) {
    return problem("bad_block", `${path}.rotation: ${block.kind} does not turn`);
  }
  const flip = (["flipX", "flipY"] as const).find((field) => block[field] !== undefined);
  if (flip !== undefined && definition?.flips !== true) {
    return problem("bad_block", `${path}.${flip}: ${block.kind} does not flip`);
  }
  // A link must be one a block may hold (#226), whatever kind it is on.
  if (block.href !== undefined && readHref(block.href) !== block.href) {
    return problem("bad_block", `${path}.href: not a web page, an email address or a block link`);
  }
  if (block.href === undefined && definition?.fields.linkCard === true) {
    return problem("bad_block", `${path}.href: ${block.kind} needs its address`);
  }
  // A drawing needs its points and an image its picture, and no other kind takes either.
  if ((block.points !== undefined) !== (definition?.fields.points === true)) {
    const why = block.points === undefined ? "needs its points" : "is not drawn from points";
    return problem("bad_block", `${path}.points: ${block.kind} ${why}`);
  }
  if ((block.image !== undefined) !== (definition?.fields.image === true)) {
    const why = block.image === undefined ? "needs its picture" : "shows no picture";
    return problem("bad_block", `${path}.image: ${block.kind} ${why}`);
  }
  if (block.tags !== undefined && definition?.fields.tags !== true) {
    return problem("bad_block", `${path}.tags: ${block.kind} takes no tags`);
  }
  if (block.table !== undefined && definition?.fields.table !== true) {
    return problem("bad_block", `${path}.table: ${block.kind} holds no table`);
  }
  return formatProblem(block, path, definition?.fields.richText);
}

/**
 * Marks or line formats a block's kind does not take or its text cannot hold (ADR-0121): a mark
 * past the end of the text, one the kind does not take, a link outside the web and mail, a list
 * on a kind with none. Null when it has none or they all fit.
 */
function formatProblem(
  block: FragmentBlock,
  path: string,
  rule: RichTextRule | undefined,
): FragmentResult | null {
  const marks = block.marks === undefined ? null : checkMarks(block.marks, block.text, rule);
  if (marks !== null && !marks.ok) return problem("bad_block", `${path}.${marks.message}`);
  const lines = block.lines === undefined ? null : checkLines(block.lines, block.text, rule, true);
  if (lines !== null && !lines.ok) return problem("bad_block", `${path}.${lines.message}`);
  return null;
}

/**
 * A block's text that cannot be pasted: a broken character, or more text than its kind holds (a
 * shape's 6,000 characters). Null when its text is fine.
 */
function textProblem(block: FragmentBlock, path: string): FragmentResult | null {
  if (hasLoneSurrogate(block.title) || hasLoneSurrogate(block.text)) {
    return problem("invalid", `${path}: holds a broken character (a lone surrogate)`);
  }
  const limit = textLimitOf(block.kind);
  if (block.text.length <= limit) return null;
  const noun = blockDefinition(block.kind)?.noun.indefinite ?? "a block";
  return problem("too_large", `${path}.text: ${noun}'s text holds at most ${limit} characters`);
}

/**
 * The first parent a fragment's block names that is not a frame of the fragment, or that closes
 * a loop of frames or one deeper than the board accepts. Null when every parent stands.
 */
function parentsProblem(blocks: readonly FragmentBlock[]): FragmentResult | null {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  for (const [index, block] of blocks.entries()) {
    if (block.parent === null) continue;
    const path = `fragment.blocks[${index}].parent`;
    const frame = byId.get(block.parent);
    if (frame === undefined) {
      return problem("invalid", `${path}: ${block.parent} is not in the fragment`);
    }
    if (!holdsBlocks(frame.kind) || frame.id === block.id) {
      return problem(
        "invalid",
        `${path}: ${block.parent} is not a frame or a group, so holds none`,
      );
    }
    // Walk up the chain of frames: coming back to the block is a loop.
    let at: FragmentBlock | undefined = frame;
    for (let depth = 0; at !== undefined; depth++) {
      if (at.id === block.id || depth > MAX_FRAME_DEPTH) {
        return problem("invalid", `${path}: frames cannot contain each other in a loop`);
      }
      at = at.parent === null ? undefined : byId.get(at.parent);
    }
  }
  return null;
}
