/**
 * @module
 *
 * The relationship index of one board (#1270, ADR-0320 addendum): what an agent's relationship
 * reads are written from, kept as the board changes rather than read from the whole board on each
 * read. For each block it keeps its alias, kind, label, the frame holding it and its place; for
 * each connector its ends, its look and its label; and the connectors between blocks as a
 * `FlowGraph` (ADR-0129), so a read follows connectors exactly as `board.flow.read` does.
 *
 * It is told what changed as ids (the CRDT's own diff, `boardChangesSince`) and reads only those
 * items again, with the few others whose reading depends on them: the blocks inside a frame that
 * came, went or changed kind, and the connectors ending on a block that came or went. Every entry
 * is stamped with the board version it last changed at, and a removed entry leaves its alias
 * behind for a while, so a read `since` a version answers only what changed after it.
 *
 * ```mermaid
 * flowchart LR
 *   DIFF["changed ids"] --> BLOCKS["read each block again"]
 *   BLOCKS -->|"came, went, new kind or frame"| WAIT["blocks it holds, connectors on it"]
 *   WAIT --> BLOCKS
 *   DIFF --> LINKS["read each connector again"]
 *   WAIT --> LINKS
 *   BLOCKS --> ENTRIES["entries stamped with the version"]
 *   LINKS --> GRAPH["FlowGraph of the connectors between blocks"]
 * ```
 */
import type { BlockKind, BlockView, ConnectorView } from "@notorious/protocol";
import { FlowGraph } from "../blocks/flowGraph.ts";
import type { CrdtVersion } from "../crdt.ts";
import {
  edgeLine,
  holdsOthers,
  type LinkDirection,
  nextAlias,
  nodeLine,
  oneLine,
  type RelationshipDetail,
  subgraphLine,
} from "./relationshipText.ts";

/**
 * The most removed entries the index remembers for `since` reads. Past it the oldest is
 * forgotten, and a read since a version before it is answered whole.
 */
export const MAX_REMOVED_ENTRIES = 10_000;

/**
 * What the index reads a board through: the few reads of `Board` it needs, so a test can hand it
 * anything shaped like a board.
 */
export interface RelationshipSource {
  block(id: string): BlockView | undefined;
  connector(id: string): ConnectorView | undefined;
  /**
   * Every block and every connector that reads, as one read of the whole board: what a build
   * takes, faster than reading each one alone.
   */
  blocks(): ReadonlyMap<string, BlockView>;
  connectors(): ReadonlyMap<string, ConnectorView>;
  connectorEnds(
    id: string,
  ): { readonly from: string | null; readonly to: string | null } | undefined;
  parentOf(id: string): string | null;
  hasBlock(id: string): boolean;
  blockIds(): string[];
  connectorIds(): string[];
}

/**
 * One block as the index keeps it.
 */
export interface IndexedBlock {
  readonly id: string;
  readonly alias: string;
  readonly kind: BlockKind;
  /**
   * Its title, or its text when it has no title, on one line and cut at 120 characters.
   */
  readonly label: string;
  /**
   * The frame or group holding it as the board reads it, or null at the top.
   */
  readonly parent: string | null;
  /**
   * The parent it stores, which differs from `parent` when that frame is gone or not a frame.
   */
  readonly storedParent: string | null;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /**
   * The board version its kind, label or frame last changed at.
   */
  readonly changed: number;
  /**
   * The board version its place or size last changed at.
   */
  readonly moved: number;
}

/**
 * How a stored connector reads: `link` between two blocks, `free` with an end on a point, or
 * `hidden` when a block it ends on is gone.
 */
export type ConnectorState = "link" | "free" | "hidden";

/**
 * One stored connector as the index keeps it.
 */
export interface IndexedConnector {
  readonly id: string;
  /**
   * The block each end stores, or null for an end on a point.
   */
  readonly from: string | null;
  readonly to: string | null;
  readonly state: ConnectorState;
  /**
   * Given while it joins two blocks, and null while it does not: then the alias waits among the
   * removals, and it takes the same one back when it joins two blocks again.
   */
  readonly alias: string | null;
  readonly direction: LinkDirection;
  readonly dashed: boolean;
  /**
   * The text of its first label, on one line and cut at 120 characters.
   */
  readonly label: string;
  /**
   * The board version it last changed at.
   */
  readonly changed: number;
}

/**
 * An entry taken out of the index: its alias, so a `since` read can say it went, and the version
 * it went at.
 */
export interface RemovedEntry {
  readonly id: string;
  readonly alias: string;
  readonly at: number;
}

/**
 * Everything the index holds, as it is saved and loaded (relationshipFile.ts).
 */
export interface RelationshipIndexState {
  readonly board: string;
  /**
   * The board version: how many changes its history holds, from every writer.
   */
  readonly version: number;
  /**
   * The CRDT version the entries were read at, which a later catch-up diffs from.
   */
  readonly crdt: CrdtVersion;
  /**
   * The version the index was built from the board whole at; a `since` before it is read whole.
   */
  readonly builtAt: number;
  /**
   * The newest version a forgotten removal was made at; a `since` before it is read whole.
   */
  readonly forgottenBefore: number;
  /**
   * The place in the list of aliases the next new entry takes.
   */
  readonly nextAlias: number;
  readonly blocks: readonly IndexedBlock[];
  readonly connectors: readonly IndexedConnector[];
  /**
   * Blocks the board stores that do not read as a block (a kind this build does not know).
   */
  readonly unread: readonly string[];
  readonly removed: readonly RemovedEntry[];
}

/**
 * The ids a change touched, as `boardChangesSince` names them.
 */
export interface ChangedItems {
  readonly blocks: Iterable<string>;
  readonly connectors: Iterable<string>;
}

/**
 * Which way a connector points, from the caps at its ends: an end with no cap carries no arrow,
 * and a connector that sets no cap ends in an arrow at its `to` end, as the board draws it.
 */
export function directionOf(connector: ConnectorView): LinkDirection {
  const start = (connector.style?.startCap ?? "none") !== "none";
  const end = (connector.style?.endCap ?? "stealth") !== "none";
  if (start && end) return "both";
  if (end) return "forward";
  return start ? "backward" : "none";
}

/**
 * The label of a block: its title, or its text when it has no title.
 */
function labelOf(block: BlockView): string {
  return oneLine(block.title.trim() === "" ? block.text : block.title);
}

/**
 * Adds `value` to the set kept under `key`.
 */
function keepIn(sets: Map<string, Set<string>>, key: string | null, value: string): void {
  if (key === null) return;
  const set = sets.get(key);
  if (set === undefined) sets.set(key, new Set([value]));
  else set.add(value);
}

/**
 * Takes `value` out of the set kept under `key`, and the set once it is empty.
 */
function dropFrom(sets: Map<string, Set<string>>, key: string | null, value: string): void {
  if (key === null) return;
  const set = sets.get(key);
  if (set === undefined) return;
  set.delete(value);
  if (set.size === 0) sets.delete(key);
}

/**
 * Whether two block entries read the same, leaving out their stamps.
 */
function sameShape(left: IndexedBlock, right: IndexedBlock): boolean {
  return left.kind === right.kind && left.label === right.label && left.parent === right.parent;
}

/**
 * Whether two block entries sit in the same place at the same size.
 */
function samePlace(left: IndexedBlock, right: IndexedBlock): boolean {
  return left.x === right.x && left.y === right.y && left.w === right.w && left.h === right.h;
}

/**
 * Whether two connector entries read the same, leaving out their stamps.
 */
function sameLink(left: IndexedConnector, right: IndexedConnector): boolean {
  return left.from === right.from && left.to === right.to && left.state === right.state &&
    left.direction === right.direction && left.dashed === right.dashed &&
    left.label === right.label;
}

/**
 * The relationships of one board, kept up to date one change at a time.
 */
export class RelationshipIndex {
  readonly board: string;
  readonly #blocks = new Map<string, IndexedBlock>();
  readonly #connectors = new Map<string, IndexedConnector>();
  readonly #unread = new Set<string>();
  /**
   * The blocks each block holds as the board reads it, in the order they joined.
   */
  readonly #children = new Map<string, Set<string>>();
  /**
   * The blocks naming each block as their stored parent, read again when it comes or goes.
   */
  readonly #storedChildren = new Map<string, Set<string>>();
  /**
   * The connectors storing each block as an end, read again when it comes or goes.
   */
  readonly #endsOn = new Map<string, Set<string>>();
  readonly #removed = new Map<string, RemovedEntry>();
  /**
   * The line each block is written as at the `labels` detail, the one most reads ask for, kept
   * until its entry changes.
   */
  readonly #lines = new Map<string, string>();
  /**
   * The same for each connector, with the aliases of the ends it was written between.
   */
  readonly #linkLines = new Map<string, { readonly ends: string; readonly line: string }>();
  /**
   * The frames and groups holding each block, nearest first, until any block changes.
   */
  readonly #holders = new Map<string, readonly IndexedBlock[]>();
  /**
   * The connectors between two blocks.
   */
  readonly graph = new FlowGraph();
  #version: number;
  #crdt: CrdtVersion;
  #builtAt: number;
  #forgottenBefore: number;
  #nextAlias: number;

  /**
   * An index holding `state`, or an empty one for `board` at version 0.
   */
  constructor(state: RelationshipIndexState) {
    this.board = state.board;
    this.#version = state.version;
    this.#crdt = state.crdt;
    this.#builtAt = state.builtAt;
    this.#forgottenBefore = state.forgottenBefore;
    this.#nextAlias = state.nextAlias;
    for (const block of state.blocks) this.#putBlock(block);
    for (const connector of state.connectors) this.#putConnector(connector);
    for (const id of state.unread) this.#unread.add(id);
    for (const entry of state.removed) this.#removed.set(entry.id, entry);
  }

  /**
   * An index of every block and connector `source` holds, at `version`. Built again in place of
   * `previous` (one that no longer matches the board), every id keeps the alias it had there and
   * new ones continue its list, so an agent's earlier read still names the same blocks.
   */
  static build(
    board: string,
    source: RelationshipSource,
    version: number,
    crdt: CrdtVersion,
    previous: RelationshipIndex | null = null,
  ): RelationshipIndex {
    const index = new RelationshipIndex({
      board,
      version,
      crdt,
      builtAt: version,
      forgottenBefore: previous === null ? 0 : previous.#forgottenBefore,
      nextAlias: previous === null ? 0 : previous.#nextAlias,
      blocks: [],
      connectors: [],
      unread: [],
      removed: previous === null ? [] : previous.#aliases(version),
    });
    const blocks = source.blocks();
    const connectors = source.connectors();
    for (const id of source.blockIds()) index.#readBlock(source, id, blocks.get(id));
    for (const id of source.connectorIds()) {
      index.#readConnector(source, id, connectors.get(id));
    }
    // What the earlier index named and the board no longer holds stays remembered as removed.
    index.#forget();
    return index;
  }

  /**
   * Every alias the index has given and still knows, as removals at `version` for the entries it
   * holds and at their own version for those it remembers removing.
   */
  #aliases(version: number): RemovedEntry[] {
    const entries = [...this.#removed.values()];
    for (const block of this.#blocks.values()) {
      entries.push({ id: block.id, alias: block.alias, at: version });
    }
    for (const connector of this.#connectors.values()) {
      if (connector.alias !== null) {
        entries.push({ id: connector.id, alias: connector.alias, at: version });
      }
    }
    return entries;
  }

  /**
   * The board version the entries were read at.
   */
  get version(): number {
    return this.#version;
  }

  /**
   * The CRDT version the entries were read at.
   */
  get crdt(): CrdtVersion {
    return this.#crdt;
  }

  /**
   * The oldest version a `since` read can answer only the changes after: before it, the index
   * was built whole or forgot a removal.
   */
  get answersSince(): number {
    return Math.max(this.#builtAt, this.#forgottenBefore);
  }

  /**
   * How many blocks the board stores, as the index counts them: those it reads and those it
   * cannot.
   */
  get storedBlocks(): number {
    return this.#blocks.size + this.#unread.size;
  }

  /**
   * How many connectors the board stores, as the index counts them.
   */
  get storedConnectors(): number {
    return this.#connectors.size;
  }

  /**
   * One block's entry, or undefined.
   */
  block(id: string): IndexedBlock | undefined {
    return this.#blocks.get(id);
  }

  /**
   * One connector's entry, or undefined.
   */
  connector(id: string): IndexedConnector | undefined {
    return this.#connectors.get(id);
  }

  /**
   * Every block's entry, in the order they joined the index.
   */
  blocks(): IterableIterator<IndexedBlock> {
    return this.#blocks.values();
  }

  /**
   * Every connector's entry, in the order they joined the index.
   */
  connectors(): IterableIterator<IndexedConnector> {
    return this.#connectors.values();
  }

  /**
   * The frames and groups holding block `id`, nearest first. The board settles loops of frames as
   * it reads them, so a loop here is only a hostile saved index, and ends the list.
   */
  holders(id: string): readonly IndexedBlock[] {
    const known = this.#holders.get(id);
    if (known !== undefined) return known;
    const holders: IndexedBlock[] = [];
    const seen = new Set<string>([id]);
    let parent = this.#blocks.get(id)?.parent ?? null;
    while (parent !== null && !seen.has(parent)) {
      seen.add(parent);
      const holder = this.#blocks.get(parent);
      if (holder === undefined) break;
      holders.push(holder);
      parent = holder.parent;
    }
    this.#holders.set(id, holders);
    return holders;
  }

  /**
   * The line block `id` is written as at `detail`: a node, or the opening of its subgraph for a
   * frame or group; empty for no such block.
   */
  blockLine(id: string, detail: RelationshipDetail): string {
    const block = this.#blocks.get(id);
    if (block === undefined) return "";
    const kept = detail === "labels" ? this.#lines.get(id) : undefined;
    if (kept !== undefined) return kept;
    const write = holdsOthers(block.kind) ? subgraphLine : nodeLine;
    const line = write(block.alias, block.kind, block.label, detail);
    if (detail === "labels") this.#lines.set(id, line);
    return line;
  }

  /**
   * The line connector `id` is written as at `detail`, between the blocks at its ends; empty for
   * one that joins no two blocks the index holds.
   */
  linkLine(id: string, detail: RelationshipDetail): string {
    const connector = this.#connectors.get(id);
    if (connector === undefined || connector.alias === null) return "";
    const fromAlias = this.#blocks.get(connector.from ?? "")?.alias;
    const toAlias = this.#blocks.get(connector.to ?? "")?.alias;
    if (fromAlias === undefined || toAlias === undefined) return "";
    const ends = `${fromAlias} ${toAlias}`;
    const kept = detail === "labels" ? this.#linkLines.get(id) : undefined;
    if (kept !== undefined && kept.ends === ends) return kept.line;
    const line = edgeLine({ ...connector, alias: connector.alias, fromAlias, toAlias }, detail);
    if (detail === "labels") this.#linkLines.set(id, { ends, line });
    return line;
  }

  /**
   * The blocks block `id` holds directly as the board reads it.
   */
  childrenOf(id: string): ReadonlySet<string> {
    return this.#children.get(id) ?? new Set();
  }

  /**
   * The entries removed after version `since`, oldest first.
   */
  removedSince(since: number): RemovedEntry[] {
    return [...this.#removed.values()].filter((entry) => entry.at > since);
  }

  /**
   * Everything the index holds, to save.
   */
  state(): RelationshipIndexState {
    return {
      board: this.board,
      version: this.#version,
      crdt: this.#crdt,
      builtAt: this.#builtAt,
      forgottenBefore: this.#forgottenBefore,
      nextAlias: this.#nextAlias,
      blocks: [...this.#blocks.values()],
      connectors: [...this.#connectors.values()],
      unread: [...this.#unread],
      removed: [...this.#removed.values()],
    };
  }

  /**
   * Reads the items `changed` names again from `source`, now at `version`, with every item whose
   * reading depends on them; answers whether any entry changed.
   */
  apply(
    source: RelationshipSource,
    changed: ChangedItems,
    version: number,
    crdt: CrdtVersion,
  ): boolean {
    this.#version = version;
    this.#crdt = crdt;
    const connectors = new Set(changed.connectors);
    let touched = false;
    const waiting = [...changed.blocks];
    const done = new Set<string>();
    // A block that came, went or changed kind or frame brings everything it holds at any depth,
    // whose frame a loop of frames can change, and the connectors ending on it.
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      if (done.has(id)) continue;
      done.add(id);
      const outcome = this.#readBlock(source, id, source.block(id));
      touched ||= outcome !== "same";
      if (outcome !== "settled") continue;
      waiting.push(...this.#storedDescendants(id).filter((held) => !done.has(held)));
      for (const connector of this.#endsOn.get(id) ?? []) connectors.add(connector);
    }
    for (const id of connectors) {
      touched = this.#readConnector(source, id, source.connector(id)) || touched;
    }
    return touched;
  }

  /**
   * Every block naming `id` as its stored parent, and those naming them, at any depth.
   */
  #storedDescendants(id: string): string[] {
    const found = new Set<string>();
    const waiting = [id];
    for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
      for (const child of this.#storedChildren.get(at) ?? []) {
        if (found.has(child) || child === id) continue;
        found.add(child);
        waiting.push(child);
      }
    }
    return [...found];
  }

  /**
   * Reads block `id` again: `same` when its entry did not change, `changed` when only its words
   * or place did, and `settled` when it came, went or changed kind or frame, which the blocks it
   * holds and the connectors on it may read differently for.
   */
  #readBlock(
    source: RelationshipSource,
    id: string,
    view: BlockView | undefined,
  ): "same" | "changed" | "settled" {
    const before = this.#blocks.get(id);
    // A block that does not read is gone, or of a kind this build does not know, which still
    // counts among what the board stores.
    if (view === undefined) {
      if (source.hasBlock(id)) this.#unread.add(id);
      else this.#unread.delete(id);
      if (before === undefined) return "same";
      this.#takeBlock(before);
      return "settled";
    }
    this.#unread.delete(id);
    const storedParent = source.parentOf(id);
    const fresh = {
      id,
      kind: view.kind,
      label: labelOf(view),
      parent: view.parent,
      storedParent,
      x: view.x,
      y: view.y,
      w: view.w,
      h: view.h,
    };
    if (before === undefined) {
      this.#putBlock({
        ...fresh,
        alias: this.#aliasFor(id),
        changed: this.#version,
        moved: this.#version,
      });
      return "settled";
    }
    const next: IndexedBlock = {
      ...fresh,
      alias: before.alias,
      changed: before.changed,
      moved: before.moved,
    };
    const shape = sameShape(before, next);
    const place = samePlace(before, next);
    if (shape && place && before.storedParent === storedParent) return "same";
    this.#dropBlock(before);
    this.#putBlock({
      ...next,
      changed: shape ? before.changed : this.#version,
      moved: place ? before.moved : this.#version,
    });
    return before.kind === next.kind && before.parent === next.parent ? "changed" : "settled";
  }

  /**
   * Reads connector `id` again; answers whether its entry changed.
   */
  #readConnector(
    source: RelationshipSource,
    id: string,
    view: ConnectorView | undefined,
  ): boolean {
    const before = this.#connectors.get(id);
    const ends = source.connectorEnds(id);
    if (ends === undefined) {
      if (before === undefined) return false;
      this.#dropConnector(before);
      if (before.alias !== null) this.#remember(id, before.alias);
      return true;
    }
    const state: ConnectorState = view === undefined
      ? "hidden"
      : typeof view.from === "string" && typeof view.to === "string"
      ? "link"
      : "free";
    // Only a connector joining two blocks holds an alias, as a build gives them. One that stops
    // joining them leaves its alias among the removals below, and takes it back from there when
    // it joins two blocks again, so a `since` reader never reads it as both there and gone.
    const alias = state === "link" ? before?.alias ?? this.#aliasFor(id) : null;
    const next: IndexedConnector = {
      id,
      from: ends.from,
      to: ends.to,
      state,
      alias,
      direction: view === undefined ? "forward" : directionOf(view),
      dashed: (view?.style?.stroke ?? "solid") !== "solid",
      label: view === undefined ? "" : oneLine(view.label),
      changed: this.#version,
    };
    if (before !== undefined && sameLink(before, next)) return false;
    if (before !== undefined) this.#dropConnector(before);
    // A connector that stops joining two blocks reads as gone to a `since` reader.
    if (before?.state === "link" && state !== "link" && before.alias !== null) {
      this.#remember(id, before.alias);
    }
    this.#putConnector(next);
    return true;
  }

  /**
   * The alias for an id joining the index: the one it had before it was removed, while that is
   * remembered, or the next of the list.
   */
  #aliasFor(id: string): string {
    const removed = this.#removed.get(id);
    if (removed !== undefined) {
      this.#removed.delete(id);
      return removed.alias;
    }
    const { alias, next } = nextAlias(this.#nextAlias);
    this.#nextAlias = next;
    return alias;
  }

  /**
   * Remembers that the entry `id` with `alias` went at this version, forgetting the oldest past
   * MAX_REMOVED_ENTRIES.
   */
  #remember(id: string, alias: string): void {
    this.#removed.delete(id);
    this.#removed.set(id, { id, alias, at: this.#version });
    this.#forget();
  }

  /**
   * Forgets the oldest removals past MAX_REMOVED_ENTRIES.
   */
  #forget(): void {
    while (this.#removed.size > MAX_REMOVED_ENTRIES) {
      const oldest = this.#removed.values().next().value;
      if (oldest === undefined) break;
      this.#removed.delete(oldest.id);
      this.#forgottenBefore = Math.max(this.#forgottenBefore, oldest.at);
    }
  }

  #putBlock(block: IndexedBlock): void {
    this.#lines.delete(block.id);
    this.#holders.clear();
    this.#blocks.set(block.id, block);
    keepIn(this.#children, block.parent, block.id);
    keepIn(this.#storedChildren, block.storedParent, block.id);
  }

  #dropBlock(block: IndexedBlock): void {
    this.#lines.delete(block.id);
    this.#holders.clear();
    this.#blocks.delete(block.id);
    dropFrom(this.#children, block.parent, block.id);
    dropFrom(this.#storedChildren, block.storedParent, block.id);
  }

  /**
   * Takes a block out of the index, remembering its alias.
   */
  #takeBlock(block: IndexedBlock): void {
    this.#dropBlock(block);
    this.#remember(block.id, block.alias);
  }

  #putConnector(connector: IndexedConnector): void {
    this.#linkLines.delete(connector.id);
    this.#connectors.set(connector.id, connector);
    keepIn(this.#endsOn, connector.from, connector.id);
    if (connector.to !== connector.from) keepIn(this.#endsOn, connector.to, connector.id);
    if (connector.state === "link") {
      this.graph.add({
        id: connector.id,
        from: connector.from ?? NO_END,
        to: connector.to ?? NO_END,
      });
    }
  }

  #dropConnector(connector: IndexedConnector): void {
    this.#linkLines.delete(connector.id);
    this.#connectors.delete(connector.id);
    dropFrom(this.#endsOn, connector.from, connector.id);
    dropFrom(this.#endsOn, connector.to, connector.id);
    this.graph.remove(connector.id);
  }
}

/**
 * The end a link never has: a point, which `FlowGraph` skips.
 */
const NO_END = Object.freeze({ x: 0, y: 0 });
