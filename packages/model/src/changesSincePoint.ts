/**
 * @module
 * The changes a board took since a point, one by one, each with what it did to which block or
 * line (ADR-0712). It is what a list of "what others changed" is made from: `boardChangesSince`
 * names the places that changed and is enough to refresh a copy, while a list also needs who,
 * when, and whether a block was added, moved, changed or removed.
 *
 * A point is a version of the board, as the frontiers `CrdtDocument.frontiers` gives, never a
 * time: a change made before the point on a device that was offline arrives after it, and is
 * read. Only the operations since the point are read. No older version is checked out and the
 * CRDT's diff is never asked for: either takes seconds on a large board.
 *
 * Whether a block was there at the point, and is there at the end, comes from the writes of its
 * own key in the `blocks` map. A change that had seen the point settles it alone. One made
 * without having seen it (another device, offline) may lose to a write from before the point, or
 * may not know of one, so for those few the board, or the writes that change had not seen, are
 * asked.
 *
 * ```mermaid
 * flowchart LR
 *   POINT["Point"] --> HELD{"Held here?"}
 *   HELD -->|"no"| UNKNOWN["unknown"]
 *   HELD -->|"thinned away"| OLDER["older"]
 *   HELD -->|"yes"| READ["Operations since the point"]
 *   READ --> PLACE["Each placed on a block or line"]
 *   PLACE --> THERE["There before, there after"]
 * ```
 */
import type { ContainerID, Frontiers, LoroDoc, PeerID } from "loro-crdt";
import { VersionVector } from "loro-crdt";
import { BOXES_ROOT } from "./blockBoxes.ts";
import {
  type Owner,
  ownerByPath,
  placeOperation,
  rootNameOf,
  type UpdateOperation,
} from "./boardChanges.ts";
import { readChangeTime } from "./boardHistory.ts";
import { comparePeerIds, type CrdtDocument, CrdtError, isPeerId, loroOf } from "./crdt.ts";
import { ITEM_ID } from "./limits.ts";

/**
 * One operation of a change, by the block or line it was made on. `part` is `item` for the block
 * or line itself, put on the board or taken off, `place` for where a block is, and `other` for
 * anything else about it. `deleted` says a value was taken away rather than written.
 */
export interface PlacedOperation {
  readonly of: "block" | "connector";
  readonly item: string;
  readonly part: "item" | "place" | "other";
  readonly deleted: boolean;
}

/**
 * One change since the point: its writer's peer, its Lamport time (which orders the changes), the
 * writer's clock in milliseconds (0 when it recorded none), its message, and what it did. A
 * change that touched no block or line, or only stamped one, has no operations.
 */
export interface PlacedChange {
  readonly peer: string;
  readonly lamport: number;
  readonly time: number;
  readonly message: string | null;
  readonly operations: readonly PlacedOperation[];
}

/**
 * Whether a block or line was on the board at the point, and is at the end of what was read. A
 * line drawn to a block that another device had removed is on the board: it is stored, and shows
 * again when that block is put back.
 */
export interface ItemPresence {
  readonly before: boolean;
  readonly after: boolean;
}

/**
 * The changes since a point in the order they apply, with the blocks and lines that were put on
 * the board or taken off at any time since (one that is not named was neither, so it is there at
 * both ends, or was gone before the point and edited by a device that did not know), and how many
 * operations sat on a block or line that can no longer be named. `unknown` when the document
 * does not hold the point, and `older` when the point is from before the history it still keeps.
 */
export type SincePoint =
  | {
    readonly changes: readonly PlacedChange[];
    readonly blocks: ReadonlyMap<string, ItemPresence>;
    readonly connectors: ReadonlyMap<string, ItemPresence>;
    readonly unplaced: number;
  }
  | "unknown"
  | "older";

/**
 * The changes on the board in `document` since `since`, up to `until` or, when that is null, all
 * of them. Both are frontiers, each `counter@peer`. An `until` that does not hold `since` is
 * `unknown`: the two are not points of one reading.
 */
export function changesSincePoint(
  document: CrdtDocument,
  since: readonly string[],
  until: readonly string[] | null,
): SincePoint {
  const loro = loroOf(document);
  loro.commit();
  const from = vectorOf(document, since);
  if (isBeforeStart(document, since, from)) return "older";
  const to = until === null ? loro.oplogVersion() : vectorOf(document, until);
  if (from === null || to === null) return "unknown";
  const order = to.compare(from);
  if (order === undefined || order < 0) return "unknown";
  const read = readOperations(loro, from, to);
  const presence = new PresenceReader(loro, from, to);
  return {
    changes: read.changes,
    blocks: presence.of("blocks", read.blocks),
    connectors: presence.of("connectors", read.connectors),
    unplaced: read.unplaced,
  };
}

/**
 * Whether a point is from before the history a thinned board still keeps. Loro refuses some such
 * points as it refuses one it never held, and answers for others leaving out what it no longer
 * has, so both are told apart here: by the heads when there is no version, else by the version.
 */
function isBeforeStart(
  document: CrdtDocument,
  heads: readonly string[],
  version: VersionVector | null,
): boolean {
  const start = Object.entries(document.historyStart());
  if (version === null) {
    // Read once: a point may name thousands of heads, and a board thousands of writers.
    const counters = new Map<string, number>();
    for (const head of heads) {
      const [, counter, writer] = /^(\d+)@(\d+)$/.exec(head) ?? [];
      if (writer !== undefined) counters.set(writer, Number(counter));
    }
    return start.some(([peer, count]) => (counters.get(peer) ?? count) + 1 < count);
  }
  const held = version.toJSON();
  return start.some(([peer, count]) => (held.get(peerIdOf(peer)) ?? 0) < count);
}

/**
 * One write of a block's or line's own key: whether it took the item away, and where it stands
 * among the writes of that key. The highest Lamport time wins, then the highest peer.
 */
interface KeyWrite {
  readonly deleted: boolean;
  readonly lamport: number;
  readonly peer: string;
  readonly counter: number;
  readonly deps: readonly string[];
}

/**
 * The first and the last write of an item's own key since the point.
 */
interface KeyWrites {
  first: KeyWrite;
  last: KeyWrite;
}

interface ReadOperations {
  readonly changes: PlacedChange[];
  readonly blocks: Map<string, KeyWrites>;
  readonly connectors: Map<string, KeyWrites>;
  readonly unplaced: number;
}

/**
 * Reads the operations between two versions, placing each on its block or line.
 */
function readOperations(loro: LoroDoc, from: VersionVector, to: VersionVector): ReadOperations {
  const blocks = new Map<string, KeyWrites>();
  const connectors = new Map<string, KeyWrites>();
  const owners = new Map<ContainerID, Owner | undefined>();
  const changes: PlacedChange[] = [];
  let unplaced = 0;
  for (const change of loro.exportJsonUpdates(from, to, false).changes) {
    const { peer, counter } = frontierOf(change.id);
    const operations: PlacedOperation[] = [];
    for (const operation of change.ops) {
      // A stamp is told from the operation alone, before the costly search for what it sits on.
      if (isStamp(operation)) continue;
      const owner = placeOperation(loro, operation, peer, owners, ownerOfOlder);
      if (owner === undefined || owner === "unplaceable") {
        unplaced++;
        continue;
      }
      const placed = placedOn(owner, operation);
      if (placed === null) continue;
      operations.push(placed);
      // Only a write of the item's own key puts it on the board or takes it off.
      if (placed.part !== "item") continue;
      noteWrite(placed.of === "block" ? blocks : connectors, placed.item, {
        deleted: placed.deleted,
        lamport: change.lamport + operation.counter - counter,
        peer,
        counter,
        deps: change.deps,
      });
    }
    changes.push({
      peer,
      lamport: change.lamport,
      time: readChangeTime(change.timestamp),
      message: change.msg ?? null,
      operations,
    });
  }
  changes.sort((left, right) =>
    left.lamport - right.lamport || comparePeerIds(left.peer, right.peer)
  );
  return { changes, blocks, connectors, unplaced };
}

/**
 * What an operation did to the block or line it sits under, or null under any other root and for
 * an id no block or line may have.
 */
function placedOn(owner: Owner, operation: UpdateOperation): PlacedOperation | null {
  if (owner.item === null || !ITEM_ID.test(owner.item)) return null;
  if (owner.root !== "blocks" && owner.root !== "connectors") return null;
  const root = rootNameOf(operation.container);
  const part = root === owner.root
    ? "item"
    : root === BOXES_ROOT && contentField(operation, "key") === owner.item
    ? "place"
    : "other";
  return {
    of: owner.root === "blocks" ? "block" : "connector",
    item: owner.item,
    part,
    deleted: contentField(operation, "type") === "delete",
  };
}

/**
 * The keys of a block's map the collaboration server stamps with who wrote and when (ADR-0226).
 */
const STAMP_KEYS: ReadonlySet<unknown> = new Set(["edited", "created", "author"]);

/**
 * Whether an operation only stamps a block: every command writes one on each block it edits, so a
 * plain move would otherwise read as a move and an edit. It is told from the operation alone,
 * before its container is looked up, since half the operations of a busy board are stamps.
 */
function isStamp(operation: UpdateOperation): boolean {
  if (!STAMP_KEYS.has(contentField(operation, "key"))) return false;
  if (rootNameOf(operation.container) !== undefined) return false;
  if (contentField(operation, "type") === "delete") return true;
  const value = contentField(operation, "value");
  return typeof value === "object" && value !== null && Object.hasOwn(value, "name");
}

/**
 * A field of an operation's content, or undefined when it has none.
 */
function contentField(operation: UpdateOperation, field: string): unknown {
  const { content } = operation;
  if (typeof content !== "object" || content === null) return undefined;
  return Object.hasOwn(content, field) ? Reflect.get(content, field) : undefined;
}

/**
 * Where a container older than the reading sits. Its path says so at about half the cost of
 * finding the operation that made it, and a container never moves to another item, so that
 * operation is looked for only when there is no path: when the container was taken away since.
 */
function ownerOfOlder(
  loro: LoroDoc,
  container: ContainerID,
  owners: Map<ContainerID, Owner | undefined>,
): Owner | undefined {
  return ownerByPath(loro, container) ?? ownerByCreation(loro, container, owners);
}

/**
 * Where an older container sat, from the operation that made it, then the one that made the
 * container that one is in, up to a root: that still names a container taken away since, which
 * has no path. A thinned board may no longer hold those operations, and then it is not placed.
 */
function ownerByCreation(
  loro: LoroDoc,
  container: ContainerID,
  owners: Map<ContainerID, Owner | undefined>,
): Owner | undefined {
  const climbed: ContainerID[] = [];
  let at = container;
  let owner: Owner | undefined;
  while (owner === undefined) {
    climbed.push(at);
    const made = creationOf(loro, at);
    if (made === undefined) {
      owner = ownerByPath(loro, at);
      break;
    }
    if (rootNameOf(made.operation.container) === undefined) {
      at = made.operation.container;
      owner = owners.get(at);
      continue;
    }
    const placed = placeOperation(loro, made.operation, made.peer, owners, ownerByPath);
    owner = placed === "unplaceable" ? undefined : placed;
    break;
  }
  for (const id of climbed) owners.set(id, owner);
  return owner;
}

/**
 * The operation that made a container and the peer that wrote it, or undefined when the document
 * no longer holds it.
 */
function creationOf(
  loro: LoroDoc,
  container: ContainerID,
): { readonly operation: UpdateOperation; readonly peer: PeerID } | undefined {
  const id = /^cid:(\d+@\d+):/.exec(container)?.[1];
  if (id === undefined) return undefined;
  const { peer, counter } = frontierOf(id);
  const operation = loro.exportJsonInIdSpan({ peer, counter, length: 1 })[0]?.ops[0];
  return operation === undefined ? undefined : { operation, peer };
}

/**
 * Keeps a write as an item's first or last since the point, where it is.
 */
function noteWrite(writes: Map<string, KeyWrites>, item: string, write: KeyWrite): void {
  const known = writes.get(item);
  if (known === undefined) {
    writes.set(item, { first: write, last: write });
    return;
  }
  if (compareWrites(write, known.first) < 0) known.first = write;
  if (compareWrites(write, known.last) > 0) known.last = write;
}

function compareWrites(left: KeyWrite, right: KeyWrite): number {
  return left.lamport - right.lamport || comparePeerIds(left.peer, right.peer);
}

/**
 * Tells which items were on the board at the point and at the end of a reading.
 */
class PresenceReader {
  readonly #loro: LoroDoc;
  readonly #from: VersionVector;
  readonly #to: VersionVector;
  readonly #point: Frontiers;
  /**
   * The counter from which each peer's changes are known to have seen the point: once one has,
   * every later one of that peer has too.
   */
  readonly #seenFrom = new Map<string, number>();

  constructor(loro: LoroDoc, from: VersionVector, to: VersionVector) {
    this.#loro = loro;
    this.#from = from;
    this.#to = to;
    this.#point = loro.vvToFrontiers(from);
  }

  /**
   * The presence of each item of `root` whose own key was written since the point.
   */
  of(root: "blocks" | "connectors", writes: ReadonlyMap<string, KeyWrites>) {
    const blindFirst = new Map<string, KeyWrite>();
    const blindLast = new Set<string>();
    for (const [item, { first, last }] of writes) {
      if (!this.#hadSeenPoint(first)) blindFirst.set(item, first);
      if (!this.#hadSeenPoint(last)) blindLast.add(item);
    }
    const before = this.#atPoint(root, blindFirst);
    const after = this.#atEnd(root, blindLast);
    const presence = new Map<string, ItemPresence>();
    for (const [item, { first, last }] of writes) {
      presence.set(item, {
        // Only a block that is there is taken away, and only one that is not is put there.
        before: before.get(item) ?? first.deleted,
        after: after.get(item) ?? !last.deleted,
      });
    }
    return presence;
  }

  #hadSeenPoint({ peer, counter }: KeyWrite): boolean {
    const seenFrom = this.#seenFrom.get(peer);
    if (seenFrom !== undefined && counter >= seenFrom) return true;
    const order = this.#loro.cmpFrontiers([{ peer: peerIdOf(peer), counter }], this.#point);
    if (order !== 1) return false;
    this.#seenFrom.set(peer, counter);
    return true;
  }

  /**
   * Which of `items` were there at the point, for those a write from before the point, unseen by
   * the first write since, decides. An item with no such write is left out.
   */
  #atPoint(
    root: "blocks" | "connectors",
    items: ReadonlyMap<string, KeyWrite>,
  ): ReadonlyMap<string, boolean> {
    if (items.size === 0) return new Map();
    const unseen = this.#standing(root, items, this.#seenByAll(items.values()), this.#from);
    if (unseen.size === 0) return unseen;
    // An unseen write may itself have lost to one that was seen, so every write is compared.
    return this.#standing(root, unseen, new VersionVector(null), this.#from);
  }

  /**
   * Which of `items` are there at the end: as the board says, or, when it has moved on past the
   * end of this reading, as the writes up to there say.
   */
  #atEnd(root: "blocks" | "connectors", items: ReadonlySet<string>): ReadonlyMap<string, boolean> {
    if (items.size === 0) return new Map();
    if (this.#loro.oplogVersion().compare(this.#to) !== 0) {
      return this.#standing(root, items, new VersionVector(null), this.#to);
    }
    const map = this.#loro.getMap(root);
    const there = new Map<string, boolean>();
    for (const item of items) there.set(item, map.get(item) !== undefined);
    return there;
  }

  /**
   * What every one of `writes` had seen: for each peer, the fewest operations any of them knew.
   */
  #seenByAll(writes: Iterable<KeyWrite>): VersionVector {
    // A peer's earliest change had seen the least of that peer's changes.
    const earliest = new Map<string, KeyWrite>();
    for (const write of writes) {
      const known = earliest.get(write.peer);
      if (known === undefined || write.counter < known.counter) earliest.set(write.peer, write);
    }
    let shared: Map<PeerID, number> | null = null;
    for (const { deps } of earliest.values()) {
      const seen = this.#loro.frontiersToVV(deps.map(frontierOf)).toJSON();
      if (shared === null) {
        shared = seen;
        continue;
      }
      for (const [peer, count] of shared) shared.set(peer, Math.min(count, seen.get(peer) ?? 0));
    }
    return new VersionVector(shared);
  }

  /**
   * Which of `items` the last write between two versions left there. One with no write between
   * them is left out.
   */
  #standing(
    root: "blocks" | "connectors",
    items: { has(item: string): boolean },
    from: VersionVector,
    to: VersionVector,
  ): ReadonlyMap<string, boolean> {
    const last = new Map<string, KeyWrites>();
    for (const change of this.#loro.exportJsonUpdates(from, to, false).changes) {
      const { peer, counter } = frontierOf(change.id);
      for (const operation of change.ops) {
        if (rootNameOf(operation.container) !== root) continue;
        const item = contentField(operation, "key");
        if (typeof item !== "string" || !items.has(item)) continue;
        noteWrite(last, item, {
          deleted: contentField(operation, "type") === "delete",
          lamport: change.lamport + operation.counter - counter,
          peer,
          counter,
          deps: change.deps,
        });
      }
    }
    const there = new Map<string, boolean>();
    for (const [item, writes] of last) there.set(item, !writes.last.deleted);
    return there;
  }
}

/**
 * The version `heads` name, or null when the document does not hold them.
 */
function vectorOf(document: CrdtDocument, heads: readonly string[]): VersionVector | null {
  const version = document.versionOfFrontiers(heads);
  return version === null ? null : VersionVector.decode(version);
}

/**
 * A change id as Loro writes it (`counter@peer`), read apart.
 */
function frontierOf(id: string): { peer: PeerID; counter: number } {
  const at = id.indexOf("@");
  return { peer: peerIdOf(id.slice(at + 1)), counter: Number(id.slice(0, at)) };
}

/**
 * A peer id Loro gave as text (inside a change's or a container's id), as Loro types it.
 */
function peerIdOf(digits: string): PeerID {
  if (isPeerId(digits)) return digits;
  throw new CrdtError("corrupt", `not a peer id: ${digits.slice(0, 40)}`);
}
