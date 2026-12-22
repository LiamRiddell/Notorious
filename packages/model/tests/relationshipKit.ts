/**
 * @module
 * Helpers for the relationship index tests (#1270): blocks, frames and connectors put on a real
 * `Board`, and an index's entries as plain sorted values, without aliases or version stamps, so
 * an index kept through edits can be compared with one built from the board whole.
 */
import {
  Board,
  boardVersion,
  type ConnectorState,
  RelationshipIndex,
  versionNumber,
} from "@notorious/model";

/**
 * Puts a sticky `id` on `board` at `x`, inside `parent` when given.
 */
export function sticky(board: Board, id: string, text: string, x = 0, parent?: string): void {
  board.addBlock({
    id,
    kind: "sticky",
    x,
    y: 0,
    w: 100,
    h: 100,
    text,
    ...(parent === undefined ? {} : { parent }),
  });
}

/**
 * Puts a frame `id` on `board` around a wide area, inside `parent` when given.
 */
export function frame(board: Board, id: string, title: string, parent?: string): void {
  board.addBlock({
    id,
    kind: "frame",
    x: -10_000,
    y: -10_000,
    w: 40_000,
    h: 40_000,
    title,
    ...(parent === undefined ? {} : { parent }),
  });
}

/**
 * The index of `board` built whole, at the version its document has reached.
 */
export function built(board: Board, id = "01JB8Q00000000000000000FWX"): RelationshipIndex {
  const crdt = boardVersion(board.document);
  return RelationshipIndex.build(id, board, versionNumber(crdt), crdt);
}

/**
 * One block entry without its alias and stamps.
 */
export type BlockShape = readonly [
  string,
  string,
  string,
  string | null,
  string | null,
  number,
  number,
];

/**
 * One connector entry without its stamps, and with whether it holds an alias in place of it.
 */
export type ConnectorShape = readonly [
  string,
  string | null,
  string | null,
  ConnectorState,
  string,
  boolean,
  string,
  boolean,
];

/**
 * What an index holds, as sorted plain values.
 */
export interface IndexShape {
  readonly blocks: readonly BlockShape[];
  readonly connectors: readonly ConnectorShape[];
  readonly edges: readonly (readonly [string, string, string])[];
  readonly unread: number;
}

/**
 * Sorts by the first value, an id.
 */
function byId<Entry extends readonly [string, ...unknown[]]>(left: Entry, right: Entry): number {
  return left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0;
}

/**
 * What `index` holds, without aliases and stamps, sorted by id.
 */
export function shapeOf(index: RelationshipIndex): IndexShape {
  // Aliases and stamps depend on the order things joined, so they are left out to compare.
  const blocks = [...index.blocks()].map((block): BlockShape => [
    block.id,
    block.kind,
    block.label,
    block.parent,
    block.storedParent,
    block.x,
    block.w,
  ]).sort(byId);
  const connectors = [...index.connectors()].map((connector): ConnectorShape => [
    connector.id,
    connector.from,
    connector.to,
    connector.state,
    connector.direction,
    connector.dashed,
    connector.label,
    // Whether it holds an alias, which only a connector joining two blocks does.
    connector.alias !== null,
  ]).sort(byId);
  const edges: (readonly [string, string, string])[] = [];
  for (const connector of index.connectors()) {
    const edge = index.graph.edge(connector.id);
    if (edge !== undefined) edges.push([connector.id, edge.from, edge.to]);
  }
  edges.sort(byId);
  return { blocks, connectors, edges, unread: index.storedBlocks - blocks.length };
}

/**
 * Every alias `index` holds, by id, for checking aliases stay with their blocks.
 */
export function aliasesOf(index: RelationshipIndex): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const block of index.blocks()) aliases.set(block.id, block.alias);
  for (const connector of index.connectors()) {
    if (connector.alias !== null) aliases.set(`connector ${connector.id}`, connector.alias);
  }
  return aliases;
}
