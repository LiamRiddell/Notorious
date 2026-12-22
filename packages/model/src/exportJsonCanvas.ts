/**
 * @module
 *
 * A board as a JSON Canvas file.
 */
import {
  type ConnectorAnchor,
  type ConnectorLabel,
  type ConnectorSide,
  type ConnectorStyle,
  type ConnectorTarget,
  DEFAULT_LAYER,
  DEFAULT_LAYER_ID,
  isHexColor,
  LABEL_MIDDLE,
  resolveConnectorStyle,
  type Waypoint,
} from "@notorious/protocol";
import { BOARD_COLOR_LIGHT, isBoardColor } from "./palette.ts";
import { isPlainStyle } from "./blocks/connectorStyle.ts";
import type { Connector } from "./boardTypes.ts";
import type { Block } from "./blocks/block.ts";
import { type BlockDefinition } from "./blocks/definition.ts";
import { exportedBlock } from "./blocks/exportParts.ts";
import { blockDefinition, isGroupKind } from "./blocks/registry.ts";
import { compareStack } from "./blocks/stackOrder.ts";
import { layersOfBlocks } from "./boardLayers.ts";
import { commentsToJson } from "./commentExport.ts";
import { withContentNodes } from "./exportContentLinks.ts";
import { NO_EXPORT_LINKS } from "./blocks/links.ts";
import { type ExportBoard, stackedBlocks } from "./exportFiles.ts";
import { tagsOf } from "./exportCsv.ts";

/**
 * Finds a kind's definition; the registry's by default, another in tests.
 */
export type DefinitionLookup = (kind: unknown) => BlockDefinition | undefined;

/**
 * The side of a block an anchor sits on, as JSON Canvas names an edge's end (ADR-0083): a side's
 * middle is that side, an exact point the side it lies nearest (the top when it is as near two),
 * and `auto` none, since JSON Canvas leaves the side to the reader.
 */
export function anchorSide(anchor: ConnectorAnchor): ConnectorSide | null {
  if (anchor === "auto") return null;
  if (typeof anchor === "string") return anchor;
  const distances: readonly [ConnectorSide, number][] = [
    ["top", anchor.y],
    ["right", 1 - anchor.x],
    ["bottom", 1 - anchor.y],
    ["left", anchor.x],
  ];
  let nearest: [ConnectorSide, number] = ["top", Infinity];
  for (const entry of distances) if (entry[1] < nearest[1]) nearest = entry;
  return nearest[0];
}

/**
 * An edge's `fromSide` or `toSide` field for an anchor, or nothing for `auto`.
 */
function sideField(
  name: "fromSide" | "toSide",
  anchor: ConnectorAnchor,
): Partial<Record<"fromSide" | "toSide", ConnectorSide>> {
  const side = anchorSide(anchor);
  return side === null ? {} : { [name]: side };
}

/**
 * The edge fields that carry a connector's style (ADR-0100): `fromEnd` and `toEnd` where they
 * differ from JSON Canvas's own defaults (no start, an arrow at the end), every cap but `none`
 * written as `arrow`, the format's one cap; `color` as a hex code, a palette color in its light
 * value, left out for the theme's own; and the whole style in `notoriousLine`, which other tools
 * ignore and an import reads back.
 */
export function lineFields(style: ConnectorStyle | undefined): Record<string, unknown> {
  if (isPlainStyle(style)) return {};
  const resolved = resolveConnectorStyle(style);
  const fromEnd = resolved.startCap === "none" ? "none" : "arrow";
  const toEnd = resolved.endCap === "none" ? "none" : "arrow";
  const color = isHexColor(resolved.color)
    ? resolved.color
    : isBoardColor(resolved.color)
    ? BOARD_COLOR_LIGHT[resolved.color]
    : undefined;
  return {
    ...(fromEnd === "none" ? {} : { fromEnd }),
    ...(toEnd === "arrow" ? {} : { toEnd }),
    ...(color === undefined ? {} : { color }),
    notoriousLine: { ...style },
  };
}

/**
 * The board as JSON Canvas 1.0: each block as its kind writes itself (notes and stickies are
 * text nodes holding their Markdown, frames are groups labeled with their name), and
 * connectors are edges. Nodes are written in the order they draw, the lowest first, as the
 * format says ("in ascending order by z-index"): layer by layer from the bottom, and on each
 * frames, each before the frames inside it, then every other block by its stacking key (#187). A
 * block on a layer other than Default carries `notoriousLayer`, its layer's name (ADR-0134), which
 * other tools ignore. A block locked in place carries
 * `notoriousLocked: true` (#132), which other tools ignore and an import reads back; a turned block
 * is written unturned, its place and size as stored, with its angle in `notoriousRotation`
 * (ADR-0104), which other tools ignore and an import reads back. A block of a
 * kind this build does not know is left out, with the connectors to it.
 */
export function boardToJsonCanvas(
  board: ExportBoard,
  definitions: DefinitionLookup = blockDefinition,
): string {
  const ids = new Set<string>();
  const byId = new Map(board.blocks.map((block) => [block.id, block]));
  const layered = layersOfBlocks(board.blocks, board.layers ?? [DEFAULT_LAYER]);
  const nodes = stackedBlocks(board, layered).flatMap((block) => {
    const definition = definitions(block.kind);
    if (definition === undefined) return [];
    ids.add(block.id);
    const parent = block.parent === null ? undefined : byId.get(block.parent);
    // A member names its group, which JSON Canvas has no field for (ADR-0126).
    const grouped = parent !== undefined && isGroupKind(parent.kind)
      ? { notoriousGroup: parent.id }
      : {};
    // A block on a layer other than Default names it, which JSON Canvas has no field for
    // (ADR-0134).
    const layer = layered.get(block.id);
    const onLayer = layer === undefined || layer.id === DEFAULT_LAYER_ID
      ? {}
      : { notoriousLayer: layer.name };
    return [{ ...canvasNode(block, definition, board), ...grouped, ...onLayer }];
  });
  // A connector to a block the board no longer has would break the file for other tools. Edges
  // go in their stacking order too.
  const lines = board.connectors
    .filter((connector) =>
      [connector.from, connector.to].every((end) => typeof end !== "string" || ids.has(end))
    )
    .toSorted((left, right) =>
      compareStack({ ...left, item: "connector" }, { ...right, item: "connector" })
    );
  // JSON Canvas joins nodes only, so a free end is written as a node of its own, after the blocks
  // so it draws above them (ADR-0089).
  const taken = new Set(ids);
  const ends: FreeEndNode[] = [];
  const nodeFor = (connector: Connector, which: "start" | "end"): string => {
    const target = which === "start" ? connector.from : connector.to;
    if (typeof target === "string") return target;
    const node = freeEndNode(`${connector.id}-${which}`, target, taken);
    ends.push(node);
    return node.id;
  };
  const edges = lines.map((connector) => ({
    id: connector.id,
    fromNode: nodeFor(connector, "start"),
    toNode: nodeFor(connector, "end"),
    ...sideField("fromSide", connector.fromAnchor),
    ...sideField("toSide", connector.toAnchor),
    ...lineFields(connector.style),
    ...labelFields(connector.labels, connector.label),
    ...waypointFields(connector.waypoints),
    // A line locked in place says so under our own key, as a locked block does (#1099).
    ...(connector.locked === true ? { notoriousLocked: true } : {}),
  }));
  // A discussion has no field in JSON Canvas, so the threads travel under a key of ours (ADR-0192).
  const comments = board.comments ?? [];
  const discussed = comments.length === 0 ? {} : { notoriousComments: commentsToJson(comments) };
  const all = withContentNodes(board, ids, [...nodes, ...ends], edges);
  return `${JSON.stringify({ ...all, ...discussed }, wellFormed, 2)}\n`;
}

/**
 * The edge field that carries a connector's waypoints (ADR-0198): the points in `notoriousWaypoints`,
 * which JSON Canvas has no field for and other tools ignore, so they draw the line between its
 * sides as before. Left out for a line that bends nowhere.
 */
export function waypointFields(
  waypoints: readonly Waypoint[] | undefined,
): Record<string, unknown> {
  return waypoints === undefined || waypoints.length === 0
    ? {}
    : { notoriousWaypoints: waypoints.map((point) => ({ x: point.x, y: point.y })) };
}

/**
 * The edge fields that carry a connector's labels (ADR-0176): its first label's text as `label`,
 * which other tools draw, and every label with its place in `notoriousLabels` when there is more
 * than one or one off the middle, turned with the line, sized or colored (#108), which an import
 * reads back. A connector read without its labels writes its `label` alone.
 */
export function labelFields(
  labels: readonly ConnectorLabel[] | undefined,
  label = "",
): Record<string, unknown> {
  const [first] = labels ?? [];
  if (labels === undefined || first === undefined) return label === "" ? {} : { label };
  const plain = labels.length === 1 && first.position === LABEL_MIDDLE &&
    first.orientation === undefined && first.size === undefined && first.color === undefined;
  return {
    label: first.text,
    ...(plain ? {} : { notoriousLabels: labels.map((label) => ({ ...label })) }),
  };
}

/**
 * A JSON value with every text in it well formed: a broken character (a lone surrogate), which
 * JSON would write as an escape other tools read back broken, becomes U+FFFD.
 */
function wellFormed(_key: string, value: unknown): unknown {
  return typeof value === "string" ? value.toWellFormed() : value;
}

/**
 * A block's flips as JSON Canvas marks only Notorious reads (ADR-0218): `notoriousFlipX` and
 * `notoriousFlipY`, each only when true and only for a kind that flips. The node's place and size
 * stay the block's box, as for a turned block.
 */
function flippedNode(
  block: Block,
  definition: BlockDefinition,
): { notoriousFlipX?: true; notoriousFlipY?: true } {
  if (!definition.flips) return {};
  return {
    ...(block.flipX === true ? { notoriousFlipX: true } : {}),
    ...(block.flipY === true ? { notoriousFlipY: true } : {}),
  };
}

/**
 * One block's JSON Canvas node: its place and size, unturned and rounded, what its kind writes,
 * and the marks only Notorious reads, each only when set: `notoriousLocked` (#132),
 * `notoriousRotation` (ADR-0104), `notoriousFlipX` and `notoriousFlipY`
 * (ADR-0218), `notoriousLink` (#226, ADR-0119), `notoriousFolded`
 * (ADR-0139), `notoriousCollapsed` (ADR-0159), `notoriousReactions` (ADR-0184) and `notoriousCreated` and
 * `notoriousEdited` (#227, ADR-0226). The node keeps the card's full size and content
 * when it is collapsed: collapse never leaves content out of an export.
 */
function canvasNode(
  block: Block,
  definition: BlockDefinition,
  board: ExportBoard,
): Record<string, unknown> {
  const place = {
    id: block.id,
    x: Math.round(block.x),
    y: Math.round(block.y),
    width: Math.round(block.w),
    height: Math.round(block.h),
  };
  const results = board.results.get(block.id) ?? [];
  const links = board.links ?? NO_EXPORT_LINKS;
  const locked = block.locked ? { notoriousLocked: true } : {};
  const turned = definition.rotatable && block.rotation !== undefined && block.rotation !== 0
    ? { notoriousRotation: block.rotation }
    : {};
  // A block's tags by name and color (ADR-0123), which JSON Canvas has no field for.
  const named = tagsOf(block, board.tags);
  const tagged = named.length === 0
    ? {}
    : { notoriousTags: named.map(({ name, color }) => ({ name, color })) };
  // A block's reactions with their counts and who chose them (ADR-0184), which JSON Canvas has no
  // field for.
  const reacted = block.reactions === undefined ? {} : {
    notoriousReactions: block.reactions.map(({ emoji, by }) => ({
      emoji,
      count: by.length,
      by: by.map(({ kind, name }) => ({ kind, name })),
    })),
  };
  // Who made the block and who last changed it, with the times (#227, ADR-0226), which JSON
  // Canvas has no field for. An import ignores both: the importer made what it imports.
  const stamped = {
    ...(block.created === undefined ? {} : { notoriousCreated: { ...block.created } }),
    ...(block.edited === undefined ? {} : { notoriousEdited: { ...block.edited } }),
  };
  // The dots the block received in the last dot vote (#1010, ADR-0243), which JSON Canvas has no
  // field for. An import ignores it: a vote is held on a board, not carried in a file.
  const voted = block.votes === undefined ? {} : { notoriousVotes: block.votes };
  return {
    ...place,
    ...definition.formats.jsonCanvas.write(exportedBlock(block, definition), results, links),
    ...stamped,
    ...voted,
    ...locked,
    ...turned,
    ...flippedNode(block, definition),
    ...(block.href === undefined ? {} : { notoriousLink: block.href }),
    ...(block.folded === true ? { notoriousFolded: true } : {}),
    ...(block.collapsed ? { notoriousCollapsed: true } : {}),
    ...tagged,
    ...reacted,
  };
}

/**
 * A free end as JSON Canvas holds it (ADR-0089): an empty text node 1 unit square with its top left
 * corner on the end's point, marked `notoriousFreeEnd` so an import reads it back as a free end.
 */
interface FreeEndNode {
  readonly id: string;
  readonly type: "text";
  readonly text: "";
  readonly x: number;
  readonly y: number;
  readonly width: 1;
  readonly height: 1;
  readonly notoriousFreeEnd: true;
}

/**
 * The node for a free end at `point`, named `wanted`, or `wanted-2` and on when a block or another
 * end already has that id. The id is added to `taken`.
 */
function freeEndNode(
  wanted: string,
  point: Exclude<ConnectorTarget, string>,
  taken: Set<string>,
): FreeEndNode {
  let id = wanted;
  for (let number = 2; taken.has(id); number++) id = `${wanted}-${number}`;
  taken.add(id);
  return {
    id,
    type: "text",
    text: "",
    x: Math.round(point.x),
    y: Math.round(point.y),
    width: 1,
    height: 1,
    notoriousFreeEnd: true,
  };
}
