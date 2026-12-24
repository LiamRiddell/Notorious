/**
 * @module
 * Bringing a board's content in from an open format (docs/product/app-flows.md, S-IMPORT): a
 * JSON Canvas 1.0 file, or Markdown files. Pure functions that read the text and answer the
 * blocks and connectors to add, placed relative to each other, or a refusal that says why.
 * They are the inverse of `export.ts`: a board exported and imported again has the same notes,
 * stickies, frames and connectors, with each line's worked-out result left for Solve to work out
 * again rather than kept as text.
 *
 * Every value is read defensively: a file is someone else's data, so sizes, ids, names and
 * nesting are checked before anything is made, and nothing in a file can reach a prototype.
 */
import {
  boolean,
  check,
  checkJson,
  fieldsOf,
  list,
  number,
  oneOf,
  optional,
  text,
  unknownValue,
  withFallback,
} from "@notorious/validation";
import {
  type BlockKind,
  type BlockStyle,
  CONNECTOR_LABELS,
  CONNECTOR_SIDES,
  CONNECTOR_WAYPOINTS,
  type ConnectorLabel,
  type ConnectorSide,
  type ConnectorStyle,
  type FramePreset,
  type ImageAsset,
  isStyleField,
  type LineFormat,
  NO_STYLE,
  normalizeColor,
  type Reaction,
  readHref,
  readRotation,
  STROKE_POINTS,
  TABLE_DATA,
  type TableData,
  type TextMark,
  type Waypoint,
} from "@notorious/protocol";
import { isLineColor, isPlainStyle, plainConnectorStyle } from "./blocks/connectorStyle.ts";
import { isBoardId } from "./blocks/links.ts";
import type { BlockDefinition } from "./blocks/definition.ts";
import { blockDefinition, isBlockKind, isGroupKind } from "./blocks/registry.ts";
import { readStyle } from "./blocks/style.ts";
import { LOCKED_FRONT_MATTER, richTextFromCanvas, unlinkedTitle } from "./blocks/exportParts.ts";
import { NOTE } from "./blocks/note.ts";
import { FRAME, frameFromCanvas, UNNAMED_FRAME } from "./blocks/frame.ts";
import { canvasImage } from "./blocks/picture.ts";
import { MAX_GROUP_DEPTH } from "./blocks/group.ts";
import { LINK_CARD } from "./blocks/linkCard.ts";
import { fencedMermaid } from "./blocks/mermaidSource.ts";
import { parentsFirst } from "./fragment.ts";
import { readReactions } from "./blockReactions.ts";
import { labelColor } from "./labelLook.ts";
import { type ImportedComment, type ImportedPin, readImportedComments } from "./commentImport.ts";

export {
  type ImportedComment,
  type ImportedPin,
  MAX_IMPORTED_MESSAGES,
  MAX_IMPORTED_THREADS,
} from "./commentImport.ts";

/**
 * The most text one import reads, all files together (100 MB).
 */
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024;

/**
 * The most blocks one import adds.
 */
export const MAX_IMPORT_BLOCKS = 10_000;

/**
 * The longest text a block keeps (the protocol's limit for one text operation).
 */
export const MAX_IMPORT_TEXT = 100_000;

/**
 * The longest title a block keeps.
 */
const MAX_IMPORT_TITLE = 500;

/**
 * Whether a kind holds other blocks (a frame), as its module says.
 */
function holds(kind: string): boolean {
  return blockDefinition(kind)?.canContain === true;
}

/**
 * A block to add, placed relative to the others, with the key of the frame it sits in.
 */
export interface ImportedBlock {
  readonly key: string;
  readonly kind: BlockKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title: string;
  readonly text: string;
  /**
   * The key of the frame it sits in, which comes before it in the list, or null.
   */
  readonly parent: string | null;
  /**
   * The style it was exported with, read through its kind; empty for none.
   */
  readonly style: BlockStyle;
  /**
   * Whether it was exported locked in place (#132): the import locks it again once it is added.
   */
  readonly locked: boolean;
  /**
   * The board a board link points at, as Notorious wrote it (ADR-0072); only a board link has
   * one, and a board the vault does not hold reads `missing` once imported.
   */
  readonly target?: string;
  /**
   * A frame's preset and whether it hides and clips its content, as Notorious wrote them
   * (ADR-0090); left out for the default and for every other kind.
   */
  readonly preset?: FramePreset;
  readonly contentHidden?: boolean;
  readonly clip?: boolean;
  /**
   * How far it was turned, as Notorious wrote it in `notoriousRotation` (ADR-0104); left out when
   * it is not and for every kind that does not turn.
   */
  readonly rotation?: number;
  /**
   * Whether it was mirrored, as Notorious wrote it in `notoriousFlipX` and `notoriousFlipY`
   * (ADR-0218); each left out when it is not and for every kind that does not flip.
   */
  readonly flipX?: true;
  readonly flipY?: true;
  /**
   * What it links to, as Notorious wrote it in `notoriousLink` (#226, ADR-0119); left out when it
   * links nowhere or the address is not one a block may hold.
   */
  readonly href?: string;
  /**
   * True when it folds away what it leads to, as Notorious wrote it in `notoriousFolded`
   * (ADR-0139); left out otherwise.
   */
  readonly folded?: true;
  /**
   * True when the card is collapsed to its header, as Notorious wrote it in `notoriousCollapsed`
   * (ADR-0159); left out otherwise.
   */
  readonly collapsed?: true;
  /**
   * A drawing's points, as Notorious wrote them under `notorious` (ADR-0106); a drawing comes in
   * only with points it can draw.
   */
  readonly points?: number[];
  /**
   * An image's picture, as Notorious wrote it under `notorious` (ADR-0117); an image comes in only
   * with a picture it can show, and with its alt text and caption.
   */
  readonly image?: ImageAsset;
  /**
   * The path a foreign JSON Canvas `file` node gave for a picture (#1896): a node another tool
   * wrote, naming a file with a picture's extension. The block is a note until the importer that
   * holds the folder finds the file inside it, stores it and makes the block an image; the path
   * is the file's own words, never opened here, and left out for any other block.
   */
  readonly pictureFile?: string;
  /**
   * A table's columns, rows and view, as Notorious wrote them under `notorious` (ADR-0331); a
   * table comes in only with data that reads whole, its rows' files naming the export's copies.
   */
  readonly table?: TableData;
  /**
   * The marks over its text and its lines' list format, as Notorious wrote them under `notorious`
   * (ADR-0121), while the node's Markdown still reads as written.
   */
  readonly marks?: TextMark[];
  readonly lines?: LineFormat[];
  /**
   * The reactions it was exported with, as Notorious wrote them in `notoriousReactions` (#894,
   * ADR-0184); left out when it had none. Read as claims: an import makes only the reactions that
   * are the importer's own, since a reaction is never made on someone else's behalf.
   */
  readonly reactions?: Reaction[];
}

/**
 * A connector to add between two imported blocks, by their keys, or with a free end at a point
 * placed as the blocks are (ADR-0089).
 */
export interface ImportedConnector {
  /**
   * The id the file gave the edge, when it gave one: a comment pinned to the edge names it
   * (ADR-0212).
   */
  readonly edge?: string;
  readonly from: string | ImportedPoint;
  readonly to: string | ImportedPoint;
  readonly label: string;
  /**
   * The side each end attaches to, as the file's `fromSide` and `toSide` say, or undefined for an
   * end the file gives no side, which attaches `auto` (ADR-0083).
   */
  readonly fromSide?: ConnectorSide;
  readonly toSide?: ConnectorSide;
  /**
   * How it is drawn (ADR-0100), from the edge's `notoriousLine`, or else its `fromEnd`, `toEnd`
   * and `color`; left out for a line drawn as the defaults draw it.
   */
  readonly style?: ConnectorStyle;
  /**
   * Its labels along the line (ADR-0176), from the edge's `notoriousLabels`; left out when the
   * file names none, and then `label` is its one label at the middle.
   */
  readonly labels?: ConnectorLabel[];
  /**
   * The points its line bends through (ADR-0198), from the edge's `notoriousWaypoints`; left out
   * when the file names none.
   */
  readonly waypoints?: Waypoint[];
  /**
   * Whether it was exported locked in place (#1099), from the edge's `notoriousLocked`: the
   * import locks it again once it is added; left out when the file does not say so.
   */
  readonly locked?: true;
}

/**
 * A free end's point, placed relative to the imported blocks.
 */
export interface ImportedPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * What an import reads: the blocks and connectors, or why nothing was imported.
 */
export type BoardImport =
  | {
    readonly ok: true;
    readonly blocks: readonly ImportedBlock[];
    readonly connectors: readonly ImportedConnector[];
    /**
     * The comment threads the file carried, each pinned to a block by its key, to an edge by the
     * file's id or to a point (ADR-0212); left out when it had none, and for Markdown.
     */
    readonly comments?: readonly ImportedComment[];
  }
  | { readonly ok: false; readonly reason: string };

/**
 * One file to import: its name and its text.
 */
export interface ImportFile {
  readonly name: string;
  readonly text: string;
}

/**
 * A worked-out result as export writes it after a line (" → £1,280.00"): a number, with a
 * currency sign before it or a short unit after it.
 */
const EXPORTED_RESULT = / → [-+−]?[$£€¥]?\d[\d,]*(?:\.\d+)?(?:\s?[^\s→]{1,8})?$/;

/**
 * `text` held to `limit` UTF-16 units without splitting a pair: an emoji the limit falls in the
 * middle of is dropped whole, so the result never ends in a broken character.
 */
function cutWhole(text: string, limit?: number): string {
  const cut = text.slice(0, limit);
  return /[\ud800-\udbff]$/.test(cut) && cut.length < text.length ? cut.slice(0, -1) : cut;
}

/**
 * Text as a block keeps it: the results export added taken off each line, and the length held
 * to the limit.
 */
export function importedText(text: string): string {
  const joined = text.split(/\r?\n/).map((line) => line.replace(EXPORTED_RESULT, "")).join("\n");
  return cutWhole(joined, MAX_IMPORT_TEXT);
}

/**
 * A card's Markdown read back: a first "# Heading" line is its title, the rest its text.
 */
export function cardFromMarkdown(markdown: string): { title: string; text: string } {
  const match = /^#[ \t]+([^\r\n]*)\r?\n(?:[ \t]*\r?\n)?/.exec(markdown);
  const title = cutWhole(unlinkedTitle((match?.[1] ?? "").trim()), MAX_IMPORT_TITLE);
  const body = match === null ? markdown : markdown.slice(match[0].length);
  return { title, text: importedText(body.replace(/\s+$/, "")) };
}

/**
 * A text field of a file, or empty when it is missing or not text.
 */
const TEXT_FIELD = withFallback(text({ max: MAX_IMPORT_BYTES }), "");

/**
 * The side of a node an edge ends on, or empty when it is missing or names no side.
 */
const SIDE_FIELD = withFallback(oneOf(["", ...CONNECTOR_SIDES]), "");

/**
 * A position on the board, or the origin when it is missing or out of range.
 */
const POSITION = withFallback(number({ min: -1e9, max: 1e9 }), 0);

/**
 * A width or height, or none when it is missing or out of range, so the kind's own size is used.
 */
const SIZE = withFallback(number({ min: 1, max: 1e6 }), 0);

/**
 * A JSON Canvas node, read leniently: a field a file got wrong reads as missing rather than
 * losing the card. Only the node's own fields are read, never anything inherited.
 */
const CANVAS_NODE = fieldsOf({
  id: TEXT_FIELD,
  type: withFallback(text({ max: 100 }), "text"),
  color: TEXT_FIELD,
  label: TEXT_FIELD,
  text: TEXT_FIELD,
  file: TEXT_FIELD,
  url: TEXT_FIELD,
  x: POSITION,
  y: POSITION,
  width: SIZE,
  height: SIZE,
  notorious: optional(unknownValue()),
  notoriousLocked: withFallback(boolean(), false),
  notoriousFrame: optional(unknownValue()),
  notoriousRotation: optional(unknownValue()),
  notoriousFlipX: withFallback(boolean(), false),
  notoriousFlipY: withFallback(boolean(), false),
  notoriousLink: optional(unknownValue()),
  notoriousFolded: withFallback(boolean(), false),
  notoriousCollapsed: withFallback(boolean(), false),
  notoriousFreeEnd: withFallback(boolean(), false),
  notoriousGroup: TEXT_FIELD,
  notoriousReactions: optional(unknownValue()),
  // Written by an export (#227, ADR-0226) and read by nothing: an importer is the maker of what it
  // imports, so a file never names a stamp.
  notoriousCreated: optional(unknownValue()),
  notoriousEdited: optional(unknownValue()),
  // Written by an export (#1010, ADR-0243) and read by nothing: a vote is held on a board.
  notoriousVotes: optional(unknownValue()),
});

/**
 * What Notorious writes on a styled block's node (ADR-0056): its kind and its style, read
 * leniently, each checked again by the kind's own rules.
 */
const NOTORIOUS_PART = fieldsOf({
  kind: withFallback(text({ max: 100 }), ""),
  style: optional(unknownValue()),
  target: optional(unknownValue()),
  points: optional(unknownValue()),
  image: optional(unknownValue()),
  table: optional(unknownValue()),
  alt: optional(unknownValue()),
  caption: optional(unknownValue()),
  title: optional(unknownValue()),
  text: optional(unknownValue()),
  marks: optional(unknownValue()),
  lines: optional(unknownValue()),
});

/**
 * A JSON Canvas edge, read leniently.
 */
const CANVAS_EDGE = fieldsOf({
  id: withFallback(text({ max: 200 }), ""),
  fromNode: TEXT_FIELD,
  toNode: TEXT_FIELD,
  label: TEXT_FIELD,
  fromSide: SIDE_FIELD,
  toSide: SIDE_FIELD,
  fromEnd: TEXT_FIELD,
  toEnd: TEXT_FIELD,
  color: TEXT_FIELD,
  notoriousLine: optional(unknownValue()),
  notoriousLabels: optional(unknownValue()),
  notoriousWaypoints: optional(unknownValue()),
  notoriousLocked: withFallback(boolean(), false),
});

/**
 * JSON Canvas's six preset colors, by the palette color each is drawn as.
 */
const CANVAS_PRESET_COLORS: ReadonlyMap<string, string> = new Map([
  ["1", "red"],
  ["2", "orange"],
  ["3", "yellow"],
  ["4", "green"],
  ["5", "cyan"],
  ["6", "violet"],
]);

/**
 * An edge's labels (ADR-0176): the `notoriousLabels` Notorious wrote, when they are a list of
 * labels the board takes, each id once; undefined otherwise, when the edge's `label` stands. A
 * color the board does not take, `none` or a name that is no palette color's, is left out, so the
 * label reads in the theme's color rather than refusing the file (#108).
 */
function edgeLabels(edge: { readonly notoriousLabels?: unknown }): ConnectorLabel[] | undefined {
  if (edge.notoriousLabels === undefined) return undefined;
  const read = check(CONNECTOR_LABELS, edge.notoriousLabels);
  if (!read.ok || read.value.length === 0) return undefined;
  const ids = new Set(read.value.map((label) => label.id));
  if (ids.size !== read.value.length) return undefined;
  return read.value.map(({ color, ...label }) => {
    const kept = labelColor(color);
    return kept === undefined || kept === "auto" ? label : { ...label, color: kept };
  });
}

/**
 * An edge's waypoints (ADR-0198): the `notoriousWaypoints` Notorious wrote, when they are a list
 * of at most MAX_WAYPOINTS points within the board; undefined otherwise, so the line runs straight
 * between its sides.
 */
function edgeWaypoints(
  edge: { readonly notoriousWaypoints?: unknown },
): Waypoint[] | undefined {
  if (edge.notoriousWaypoints === undefined) return undefined;
  const read = check(CONNECTOR_WAYPOINTS, edge.notoriousWaypoints);
  return read.ok && read.value.length > 0 ? read.value : undefined;
}

/**
 * An edge's style (ADR-0100): the `notoriousLine` Notorious wrote, read field by field, or else
 * what JSON Canvas says, a cap at either end that is not `none` read as the reference whiteboard's
 * default arrowhead and a hex or preset color kept; empty for a line drawn as the defaults draw it.
 */
function edgeStyle(edge: {
  readonly fromEnd: string;
  readonly toEnd: string;
  readonly color: string;
  readonly notoriousLine?: unknown;
}): ConnectorStyle {
  if (edge.notoriousLine !== undefined) return plainConnectorStyle(edge.notoriousLine);
  const color = CANVAS_PRESET_COLORS.get(edge.color) ?? normalizeColor(edge.color);
  return plainConnectorStyle({
    ...(edge.fromEnd === "arrow" ? { startCap: "stealth" } : {}),
    ...(edge.toEnd === "none" ? { endCap: "none" } : {}),
    ...(isLineColor(color) ? { color } : {}),
  });
}

/**
 * A JSON Canvas file: its nodes and edges, each read on its own so one bad entry is skipped.
 * The lists are bounded by the file's size; the node count is checked by the import, which
 * names it.
 */
const JSON_CANVAS = fieldsOf({
  nodes: optional(list(unknownValue(), { max: MAX_IMPORT_BYTES })),
  edges: optional(list(unknownValue(), { max: MAX_IMPORT_BYTES })),
  notoriousComments: optional(unknownValue()),
});

/**
 * The mark a vault export puts on the file node and edge of a block's written content.
 */
const CONTENT_LINK_MARK = fieldsOf({ notoriousContent: optional(boolean()) });

/**
 * The text of a JSON Canvas node, by its type: a text node's Markdown, a file node's path, a
 * link node's address.
 */
function nodeText(node: { text: string; file: string; url: string }, type: string): string {
  if (type === "file") return node.file;
  if (type === "link") return node.url;
  return node.text;
}

/**
 * The kind JSON Canvas's yellow text node is read as: the sticky, whose definition is the stickies
 * plugin's (ADR-0384), joined in every process that reads a board.
 */
const STICKY_KIND: BlockKind = "sticky";

/**
 * The kind a node any tool wrote imports as: a frame for a group, a link card for a link node to an
 * address a block may hold (ADR-0120), a sticky for JSON Canvas's yellow, a Mermaid diagram for a
 * text node holding one `mermaid` fence and nothing else, as Obsidian keeps one (#1263), and a
 * note otherwise.
 */
function plainKind(
  node: { type: string; color: string; text: string },
  address: string | undefined,
): BlockKind {
  if (node.type === CANVAS_GROUP_TYPE) return FRAME.kind;
  if (address !== undefined) return LINK_CARD.kind;
  if (node.color === "3") return STICKY_KIND;
  // The diagram's definition is the diagrams plugin's (ADR-0391), so its kind is named as the
  // protocol names it.
  return node.type === "text" && fencedMermaid(node.text) !== undefined ? "mermaid" : NOTE.kind;
}

/**
 * A card's title and text from a node's text: its Markdown read as a title and a body, or, for a
 * kind with no title (a shape), all of it as the body, as long as the kind holds.
 */
function cardOf(definition: BlockDefinition, markdown: string): { title: string; text: string } {
  const limit = definition.fields.maxText ?? Number.POSITIVE_INFINITY;
  if (definition.fields.title === "none") return { title: "", text: cutWhole(markdown, limit) };
  const card = cardFromMarkdown(markdown);
  return { title: card.title, text: cutWhole(card.text, limit) };
}

/**
 * The most characters of a picture's path a file node may name for an import to look it up.
 */
const MAX_PICTURE_PATH = 1_000;

/**
 * The file extensions of the pictures an image holds, as another tool names them.
 */
const PICTURE_EXTENSION = /\.(?:png|jpe?g|gif|webp|bmp|svg)$/i;

/**
 * The path a foreign `file` node names, when it names a picture: text of a sensible length with a
 * picture's extension, or undefined. Only its look is read; whether it lies inside a folder is
 * for the importer that opens one.
 */
function pictureFileOf(file: string): string | undefined {
  if (file.length === 0 || file.length > MAX_PICTURE_PATH || !file.isWellFormed()) return undefined;
  return PICTURE_EXTENSION.test(file) ? file : undefined;
}

/**
 * The JSON Canvas node type of a group, a box around nodes: Notorious reads it as a frame unless
 * the node names its kind.
 */
const CANVAS_GROUP_TYPE = "group";

/**
 * One JSON Canvas node as a block, or null for a node that is not an object.
 */

function nodeBlock(raw: unknown, index: number): (ReadNode & { id: string }) | null {
  const read = check(CANVAS_NODE, raw);
  if (!read.ok) return null;
  // The file node a vault export wrote for a block's content (#1676) is that block's, not a card:
  // it is passed over, and its edge with it, since an edge joins only what the import made.
  const marked = check(CONTENT_LINK_MARK, raw);
  if (marked.ok && marked.value.notoriousContent === true) return null;
  const node = read.value;
  const part = check(NOTORIOUS_PART, node.notorious);
  const named = part.ok && isBlockKind(part.value.kind) ? part.value.kind : undefined;
  const target = part.ok && isBoardId(part.value.target) ? part.value.target : undefined;
  // A kind that links to a board comes in only with a target it can point at; without one, the
  // node is read as any tool's node would be.
  const linking = named !== undefined && blockDefinition(named)?.fields.target === true;
  // A kind drawn from points (a drawing, ADR-0106) comes in only with points it can draw.
  const points = part.ok ? check(STROKE_POINTS, part.value.points) : undefined;
  const drawing = named !== undefined && blockDefinition(named)?.fields.points === true;
  // A kind that shows a picture (an image, ADR-0117) comes in only with a picture it can show.
  const image = part.ok && node.type === "file" ? canvasImage(part.value.image) : undefined;
  const picturing = named !== undefined && blockDefinition(named)?.fields.image === true;
  // A link card (ADR-0120) comes in only on a link node with an address it can stand for.
  const address = node.type === "link" ? readHref(node.url) : undefined;
  const carding = named !== undefined && blockDefinition(named)?.fields.linkCard === true;
  // A table (ADR-0331) comes in only with data that reads whole; otherwise its Markdown is a note.
  const table = part.ok ? check(TABLE_DATA, part.value.table) : undefined;
  const tabling = named !== undefined && blockDefinition(named)?.fields.table === true;
  const unusable = (linking && target === undefined) || (drawing && points?.ok !== true) ||
    (picturing && image === undefined) || (carding && address === undefined) ||
    (tabling && table?.ok !== true);
  const kind: BlockKind = (unusable ? undefined : named) ?? plainKind(node, address);
  const definition = blockDefinition(kind) ?? NOTE;
  const size = definition.defaultSize;
  const style = part.ok ? readStyle(definition, part.value.style) : NO_STYLE;
  const plain = nodeCard(definition, node, part.ok ? part.value : {});
  // A card's rich text comes back from what Notorious wrote, while its Markdown reads as written.
  const rich = part.ok
    ? richTextFromCanvas(part.value, definition.fields.richText, plain.text)
    : null;
  const card = rich === null ? plain : { ...plain, ...rich };
  // An angle is read only for a kind that turns; one that is no finite number reads as none.
  const turned = definition.rotatable ? readRotation(node.notoriousRotation) : 0;
  // A link is read only when it is one a block may hold (#226); a link card's is its address.
  const href = blockDefinition(kind)?.fields.linkCard === true
    ? address
    : readHref(node.notoriousLink);
  const reactions = readReactions(node.notoriousReactions);
  // A file node from another tool that names a picture stays a note, its path kept for a folder
  // import to turn into an image (#1896).
  const pictureFile = kind === NOTE.kind && node.type === "file"
    ? pictureFileOf(node.file)
    : undefined;
  return {
    id: node.id,
    key: `n${index}`,
    kind,
    x: Math.round(node.x),
    y: Math.round(node.y),
    w: node.width === 0 ? size.w : Math.round(node.width),
    h: node.height === 0 ? size.h : Math.round(node.height),
    ...card,
    parent: null,
    style,
    locked: node.notoriousLocked,
    ...(definition.fields.target && target !== undefined ? { target } : {}),
    ...(definition.fields.framing === true ? frameFromCanvas(node) : {}),
    ...(turned === 0 ? {} : { rotation: turned }),
    // A flip is read only for a kind that flips (ADR-0218).
    ...(definition.flips && node.notoriousFlipX ? { flipX: true } : {}),
    ...(definition.flips && node.notoriousFlipY ? { flipY: true } : {}),
    ...(href === undefined ? {} : { href }),
    ...(pictureFile === undefined ? {} : { pictureFile }),
    ...(node.notoriousFolded ? { folded: true } : {}),
    ...(node.notoriousCollapsed ? { collapsed: true } : {}),
    ...(reactions.length === 0 ? {} : { reactions }),
    ...(definition.fields.points === true && points?.ok === true ? { points: points.value } : {}),
    ...(definition.fields.image === true && image !== undefined ? { image } : {}),
    ...(definition.fields.table === true && table?.ok === true ? { table: table.value } : {}),
    groupNode: node.notoriousGroup,
  };
}

/**
 * A node's title and text for a block of `definition`'s kind: a frame keeps its label, an image
 * its caption and alt text, a kind with no text of its own (a board link) keeps none, and a card
 * reads its Markdown.
 */
function nodeCard(
  definition: BlockDefinition,
  node: { label: string; text: string; file: string; url: string; type: string },
  part: { readonly alt?: unknown; readonly caption?: unknown; readonly title?: unknown },
): { title: string; text: string } {
  // The word Notorious writes for a frame with no name reads back as none.
  if (holds(definition.kind)) {
    const named = node.label === UNNAMED_FRAME ? "" : node.label;
    return { title: cutWhole(named, MAX_IMPORT_TITLE), text: "" };
  }
  if (definition.fields.linkCard === true) {
    return { title: notoriousText(part.title, MAX_IMPORT_TITLE), text: "" };
  }
  // A diagram's text is its source: the fence a Markdown tool keeps it in is taken off (#1263).
  if (definition.fields.diagram === true) {
    const text = nodeText(node, node.type);
    return { title: "", text: cutWhole(fencedMermaid(text) ?? text, definition.fields.maxText) };
  }
  if (definition.fields.image === true) {
    const limit = definition.fields.maxText ?? MAX_IMPORT_TITLE;
    return {
      title: notoriousText(part.caption, MAX_IMPORT_TITLE),
      text: notoriousText(part.alt, limit),
    };
  }
  return definition.fields.body
    ? cardOf(definition, nodeText(node, node.type))
    : { title: "", text: "" };
}

/**
 * Text Notorious wrote under `notorious`, cut to `limit`, or "" for anything that is not text.
 */
function notoriousText(value: unknown, limit: number): string {
  return typeof value === "string" && value.isWellFormed() ? cutWhole(value, limit) : "";
}

/**
 * A block read from a node, with the file's id of the group it is a member of (ADR-0126), or "".
 */
type ReadNode = ImportedBlock & { readonly groupNode: string };

/**
 * A block read from a node, with the key of the group it is a member of, or "".
 */
type GroupedBlock = ImportedBlock & { readonly group: string };

/**
 * Whether a block of `kind` holds others: a frame by where they are, or a group by its members.
 */
function holder(kind: string): boolean {
  return holds(kind) || isGroupKind(kind);
}

/**
 * The group each block is kept a member of, by key: the group it names, when that is a group of
 * the file and the block is no frame. A file can name groups in a loop or nested deeper than a
 * board holds them; a membership that would close a loop, or put a group more than
 * MAX_GROUP_DEPTH groups deep, is dropped, and the block is placed by where it sits instead.
 */
function groupMemberships(
  blocks: readonly GroupedBlock[],
  groups: ReadonlySet<string>,
): Map<string, string> {
  const kept = new Map<string, string>();
  for (const block of blocks) {
    if (!groups.has(block.group) || block.group === block.key || holds(block.kind)) continue;
    // A walk up the memberships kept so far that comes back to the block would close a loop; one
    // longer than the deepest nesting is too deep in any case, so the walk stops there.
    let at: string | undefined = block.group;
    for (let steps = 0; at !== undefined && at !== block.key && steps <= MAX_GROUP_DEPTH; steps++) {
      at = kept.get(at);
    }
    if (at === undefined) kept.set(block.key, block.group);
  }
  // Each group's depth, the groups around it first; one past the limit leaves its group.
  const depths = new Map<string, number>();
  for (const key of groups) {
    const chain: string[] = [];
    for (let at: string | undefined = key; at !== undefined && !depths.has(at); at = kept.get(at)) {
      chain.push(at);
    }
    for (const group of chain.reverse()) {
      const around = kept.get(group);
      const depth = 1 + (around === undefined ? 0 : depths.get(around) ?? 0);
      if (depth > MAX_GROUP_DEPTH) kept.delete(group);
      depths.set(group, depth > MAX_GROUP_DEPTH ? 1 : depth);
    }
  }
  return kept;
}

/**
 * The parent each block has: the group it names as a member, when that is a group of the file and
 * the block is no frame (ADR-0126); otherwise the smallest frame holding its middle, never itself.
 */
function framed(blocks: readonly GroupedBlock[]): ImportedBlock[] {
  const groups = new Set(blocks.filter((block) => isGroupKind(block.kind)).map((each) => each.key));
  const frames = blocks.filter((block) => holds(block.kind))
    .toSorted((first, second) => first.w * first.h - second.w * second.h);
  const memberships = groupMemberships(blocks, groups);
  const parentOf = (block: GroupedBlock) => {
    const group = memberships.get(block.key);
    if (group !== undefined) return group;
    const middle = { x: block.x + block.w / 2, y: block.y + block.h / 2 };
    // A frame only holds blocks smaller than itself, so frames never loop.
    return frames.find((frame) =>
      frame.key !== block.key && frame.w * frame.h > block.w * block.h &&
      middle.x >= frame.x && middle.x <= frame.x + frame.w &&
      middle.y >= frame.y && middle.y <= frame.y + frame.h
    )?.key ?? null;
  };
  const placed = blocks.map((block) => {
    const { group: _group, ...rest } = block;
    return { ...rest, parent: parentOf(block) };
  });
  // Frames and groups go first, each after the one holding it, so every parent is added before what
  // sits in it; otherwise the file's order stands. JSON Canvas lists nodes from the lowest up, and
  // each block added goes above the last in its band, so the board stacks them as the file did; a
  // group, which draws nothing, goes under its members.
  const holdersFirst = parentsFirst(
    placed.filter((block) => holder(block.kind)).map((block) => ({ ...block, id: block.key })),
  ).map(({ id: _id, ...block }) => block);
  return [...holdersFirst, ...placed.filter((block) => !holder(block.kind))];
}

/**
 * One JSON Canvas edge as a connector between the blocks and free ends it names, or none for an
 * edge that is not one, joins nothing the import made, or joins a point to itself.
 */
function edgeConnector(
  raw: unknown,
  keys: ReadonlyMap<string, string>,
  points: ReadonlyMap<string, ImportedPoint>,
): ImportedConnector[] {
  const edge = check(CANVAS_EDGE, raw);
  if (!edge.ok) return [];
  // Both ends must be something the import made, and two free ends must not be one point.
  const from = keys.get(edge.value.fromNode) ?? points.get(edge.value.fromNode);
  const to = keys.get(edge.value.toNode) ?? points.get(edge.value.toNode);
  if (from === undefined || to === undefined || from === to) return [];
  if (typeof from !== "string" && typeof to !== "string") {
    if (from.x === to.x && from.y === to.y) return [];
  }
  // The sides, style, labels and bends the edge carries, each only when it says something.
  const { fromSide, toSide } = edge.value;
  const style = edgeStyle(edge.value);
  const labels = edgeLabels(edge.value);
  const waypoints = edgeWaypoints(edge.value);
  return [{
    ...(edge.value.id === "" ? {} : { edge: edge.value.id }),
    from,
    to,
    label: cutWhole(edge.value.label, MAX_IMPORT_TITLE),
    ...(labels === undefined ? {} : { labels }),
    ...(waypoints === undefined ? {} : { waypoints }),
    ...(edge.value.notoriousLocked ? { locked: true } : {}),
    ...(fromSide === "" || typeof from !== "string" ? {} : { fromSide }),
    ...(toSide === "" || typeof to !== "string" ? {} : { toSide }),
    ...(isPlainStyle(style) ? {} : { style }),
  }];
}

/**
 * A JSON Canvas 1.0 file's text nodes, file and link nodes as notes (yellow ones as stickies),
 * groups as frames, and edges as connectors between them.
 */
export function importJsonCanvas(text: string): BoardImport {
  if (text.length > MAX_IMPORT_BYTES) return refused("This file is over the 100 MB limit");
  const canvas = checkJson(JSON_CANVAS, text);
  if (!canvas.ok) return refused("This file isn't JSON Canvas");
  const nodes = canvas.value.nodes ?? [];
  const edges = canvas.value.edges ?? [];
  if (nodes.length > MAX_IMPORT_BLOCKS) {
    return refused(
      `This file has ${nodes.length} cards; one import adds at most ${MAX_IMPORT_BLOCKS}`,
    );
  }
  // A node Notorious wrote for a free end (ADR-0089) is an end's point, not a card.
  const points = new Map<string, ImportedPoint>();
  const cards = nodes.filter((raw) => {
    const node = check(CANVAS_NODE, raw);
    if (!node.ok || !node.value.notoriousFreeEnd) return true;
    points.set(node.value.id, { x: Math.round(node.value.x), y: Math.round(node.value.y) });
    return false;
  });
  const read = cards.map(nodeBlock).filter((block) => block !== null);
  // Edges name nodes by the file's ids; each maps to its block's key, or to a free end's point.
  const keys = new Map(read.map((block) => [block.id, block.key]));
  const connectors = edges.flatMap((raw) => edgeConnector(raw, keys, points));
  if (read.length === 0) return refused("This file has no cards to import");
  const comments = pinnedComments(readImportedComments(canvas.value.notoriousComments), keys);
  return {
    ok: true,
    blocks: framed(
      read.map(({ id: _id, groupNode, ...block }) => ({
        ...block,
        group: keys.get(groupNode) ?? "",
      })),
    ),
    connectors,
    ...(comments.length === 0 ? {} : { comments }),
  };
}

/**
 * The threads whose pin the import can keep: a pin on a node reads as the key of the block made
 * from it, and a thread pinned to a node the import did not make (a free end, a node that was not
 * a card) is left out. A pin on an edge keeps the file's id, which the connector carries.
 */
function pinnedComments(
  threads: readonly ImportedComment[],
  keys: ReadonlyMap<string, string>,
): ImportedComment[] {
  return threads.flatMap((thread): ImportedComment[] => {
    const pin: ImportedPin = thread.pin;
    if (pin.type !== "block") return [thread];
    const key = keys.get(pin.node);
    return key === undefined ? [] : [{ ...thread, pin: { ...pin, node: key } }];
  });
}

/**
 * Markdown files as notes, one each, titled by their first heading or else their file name,
 * laid out in rows of four.
 */
export function importMarkdown(files: readonly ImportFile[]): BoardImport {
  // The files as a whole are checked first, so nothing is read from a refused import.
  const total = files.reduce((sum, file) => sum + file.text.length, 0);
  if (total > MAX_IMPORT_BYTES) return refused("These files are over the 100 MB limit");
  if (files.length === 0) return refused("Choose a Markdown file to import");
  if (files.length > MAX_IMPORT_BLOCKS) {
    return refused(`One import adds at most ${MAX_IMPORT_BLOCKS} notes`);
  }
  // Each file is a note: its front matter, then its heading or else its name as the title.
  const blocks = files.map((file, index): ImportedBlock => {
    const styled = styleFromFrontMatter(file.text);
    const card = cardFromMarkdown(styled.rest);
    const name = cutWhole(file.name.replace(/\.(md|markdown|txt)$/i, ""), MAX_IMPORT_TITLE);
    return {
      key: `n${index}`,
      kind: "note",
      x: (index % 4) * 360,
      y: Math.floor(index / 4) * 240,
      ...NOTE.defaultSize,
      title: card.title === "" ? name : card.title,
      text: card.text,
      parent: null,
      style: readStyle(NOTE, styled.style),
      locked: styled.locked,
    };
  });
  return { ok: true, blocks, connectors: [] };
}

/**
 * A refusal with its reason.
 */
function refused(reason: string): BoardImport {
  return { ok: false, reason };
}

/**
 * The most lines of front matter read: one a style field a note takes, the lock's and the frame's.
 */
const MAX_FRONT_MATTER_LINES = 14;

/**
 * A front matter value written as a JSON string, as long as a style value can be.
 */
const FRONT_MATTER_TEXT = text({ max: 40 });

/**
 * A style an export wrote as Markdown front matter (`styleFrontMatter`), whether it said the card
 * was locked in place (#132), and the Markdown after it. Front matter is read only when every
 * line is a style field, `locked: true` or the frame the card sat in, which is left out, so a file
 * another tool wrote with front matter of its own keeps it as text. Each value is a JSON string or
 * a number, as the export writes it; the kind's rules read the result again.
 */
export function styleFromFrontMatter(
  markdown: string,
): { style: unknown; locked: boolean; rest: string } {
  const none = { style: undefined, locked: false, rest: markdown };
  const match = /^---\r?\n((?:[^\r\n]*\r?\n){1,14}?)---\r?\n(?:[ \t]*\r?\n)?/.exec(markdown);
  if (match === null) return none;
  const lines = (match[1] ?? "").split(/\r?\n/).filter((line) => line !== "");
  const style = new Map<string, unknown>();
  let locked = false;
  for (const line of lines.slice(0, MAX_FRONT_MATTER_LINES)) {
    if (line === LOCKED_FRONT_MATTER) {
      locked = true;
      continue;
    }
    // The frame a card sat in is kept for a reader of the file; the board is not given one.
    if (FRAME_LINE.test(line)) continue;
    const field = /^([A-Za-z]+): (.{1,40})$/.exec(line);
    if (field === null || !isStyleField(field[1])) return none;
    style.set(field[1], frontMatterValue(field[2] ?? ""));
  }
  return { style: Object.fromEntries(style), locked, rest: markdown.slice(match[0].length) };
}

/**
 * The front matter line of the frame a card sat in: a JSON string of at most the 200 characters an
 * export writes, each up to five parts here when JSON escapes it (`\u0001`).
 */
const FRAME_LINE = /^frame: "(?:[^"\\\r\n]|\\.){0,1000}"$/;

/**
 * One front matter value: a JSON string, a number, or the word as it is.
 */
function frontMatterValue(text: string): unknown {
  if (/^-?[0-9]+(?:\.[0-9]+)?$/.test(text)) return Number(text);
  const quoted = checkJson(FRONT_MATTER_TEXT, text);
  return quoted.ok ? quoted.value : text;
}
