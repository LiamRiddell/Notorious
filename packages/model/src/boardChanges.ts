/**
 * @module
 * What changed on a board since a version of it (ADR-0154): the blocks and connectors whose maps
 * or text changed, and the other roots touched (the tags, the layers, the board's settings). A
 * reader that keeps a copy of what a board said (the search index on disk) records the version it
 * read, and after a restart asks only what changed since, rather than reading the board whole.
 *
 * The answer covers every writer: a person, an agent, a change merged from another device. It comes
 * from the operations the document holds since the version (the CRDT's JSON update, each new
 * container placed by the operation that made it), and from the CRDT's own diff between the two
 * versions for a change of very many operations or one the update cannot place. Reading the diff
 * of a change that adds 1,000 blocks took 94 to 200 ms, on the core's thread; its operations are
 * read in about 30 ms (#1487, ADR-0349). It is null when the version cannot be diffed against: one
 * this document does not hold (a different board, a later version, history thinned away), or one
 * so old that more than `limit` places changed, which is read whole faster. What is named is what
 * the operations touched, which can include a place a later operation put back: a reader reads
 * those places again and finds them as they are.
 *
 * ```mermaid
 * flowchart LR
 *   SAVED["The version a reader saved"] --> HELD{"Does the document<br/>hold it?"}
 *   HELD -->|"no"| WHOLE["null: read whole"]
 *   HELD -->|"yes"| DIFF["The operations since, or the CRDT's diff"]
 *   DIFF -->|"over the limit"| WHOLE
 *   DIFF --> ITEMS["Blocks, connectors and roots changed"]
 * ```
 */
import type { ContainerID, LoroDoc, VersionVector } from "loro-crdt";
import { isNotoriousError } from "@notorious/validation/errors";
import type { CrdtDocument, CrdtVersion } from "./crdt.ts";
import { loroOf, versionRecord, versionVectorOf } from "./crdt.ts";
import { ITEM_ID } from "./limits.ts";
import { blockOfBoxKey, BOXES_ROOT } from "./blockBoxes.ts";

/**
 * The most changed places (a block's map, its text, a root map) read one by one; past it a reader
 * is told to read the board whole, which is then the cheaper of the two.
 */
export const MAX_CHANGED_PLACES = 10_000;

/**
 * The most operations since a version that are read as the document's JSON update; past it the
 * change is read as the CRDT's diff, whose size is bounded by `limit` instead.
 */
export const MAX_UPDATE_OPERATIONS = 400_000;

/**
 * What changed on a board between two versions: the ids of the blocks and connectors added,
 * changed or removed, and the names of the other roots that changed.
 */
export interface BoardChanges {
  readonly blocks: ReadonlySet<string>;
  readonly connectors: ReadonlySet<string>;
  readonly roots: ReadonlySet<string>;
}

/**
 * The version a board's document has reached, as a plain record a reader can save and hand back
 * to `boardChangesSince`.
 */
export function boardVersion(document: CrdtDocument): CrdtVersion {
  const loro = loroOf(document);
  loro.commit();
  return versionRecord(loro.oplogVersion());
}

/**
 * What changed on the board in `document` since `since`, or null when that cannot be told by a
 * diff: `since` is not a version this document holds, or more than `limit` places changed.
 */
export function boardChangesSince(
  document: CrdtDocument,
  since: CrdtVersion,
  limit = MAX_CHANGED_PLACES,
): BoardChanges | null {
  const loro = loroOf(document);
  loro.commit();
  const vector = versionVectorOf(since);
  if (vector === null) return null;
  // Only a version the document has reached or passed can be diffed from: a later or a parallel
  // one holds changes this copy has never seen.
  const order = loro.oplogVersion().compare(vector);
  if (order !== 0 && order !== 1) return null;
  // A thinned board keeps no change from before its cut, so a version below it cannot be diffed.
  if (loro.isShallow()) {
    const cut = vector.compare(loro.frontiersToVV(loro.shallowSinceFrontiers()));
    if (cut !== 0 && cut !== 1) return null;
  }
  const changes = {
    blocks: new Set<string>(),
    connectors: new Set<string>(),
    roots: new Set<string>(),
  };
  if (order === 0) return changes;
  if (operationsSince(loro, vector) <= MAX_UPDATE_OPERATIONS) {
    const read = changesFromOperations(loro, vector, changes, limit);
    if (read !== undefined) return read;
  }
  try {
    const diff = loro.diff(loro.vvToFrontiers(vector), loro.oplogFrontiers(), false);
    if (diff.length > limit) return null;
    for (const [container, change] of diff) {
      const path = loro.getPathToContainer(container);
      if (path !== undefined) {
        addChange(changes, path, change.type === "map" ? change.updated : null);
      }
    }
  } catch (error) {
    // A version below a thinned board's cut has no history left to diff from: Loro refuses the
    // diff. A NotoriousError of ours is a fault, never that, and goes on.
    if (isNotoriousError(error)) throw error;
    return null;
  }
  return changes;
}

/**
 * Notes one changed place: a block or connector by its id, or the root it sits under. `updated`
 * holds the keys a map's diff names, for a root map that names the items added or removed.
 */
function addChange(
  changes: { blocks: Set<string>; connectors: Set<string>; roots: Set<string> },
  path: readonly unknown[],
  updated: Readonly<Record<string, unknown>> | null,
): void {
  const root = path[0];
  if (typeof root !== "string") return;
  // A box moved or resized names its block by the key it is kept under (blockBoxes.ts).
  if (root === BOXES_ROOT && path.length === 1 && updated !== null) {
    for (const key of Object.keys(updated)) {
      const block = blockOfBoxKey(key);
      if (block !== null && ITEM_ID.test(block)) changes.blocks.add(block);
    }
    return;
  }
  const into = root === "blocks"
    ? changes.blocks
    : root === "connectors"
    ? changes.connectors
    : undefined;
  if (into === undefined) {
    changes.roots.add(root);
    return;
  }
  // The board's own map of blocks names those added or taken away; an item's own map, or its
  // text, names that item.
  if (path.length === 1 && updated !== null) {
    for (const id of Object.keys(updated)) if (ITEM_ID.test(id)) into.add(id);
    return;
  }
  const id = path[1];
  if (typeof id === "string" && ITEM_ID.test(id)) into.add(id);
}

/**
 * How many operations the document holds past `vector`.
 */
function operationsSince(loro: LoroDoc, vector: VersionVector): number {
  const before = vector.toJSON();
  let past = 0;
  for (const [peer, count] of loro.oplogVersion().toJSON()) {
    past += count - (before.get(peer) ?? 0);
  }
  return past;
}

/**
 * The prefix Loro's JSON update puts before the id of a container a map operation creates.
 */
const CONTAINER_VALUE = "\u{1F99C}:";

/**
 * Where a container sits: under the root `root`, and under the item `item` of a root of blocks or
 * connectors, or null under any other root. For this package only.
 */
export interface Owner {
  readonly root: string;
  readonly item: string | null;
}

/**
 * One operation of the CRDT's JSON update, as far as it is read here. For this package only.
 */
export interface UpdateOperation {
  readonly container: ContainerID;
  readonly content: unknown;
  readonly counter: number;
}

/**
 * Finds where a container older than the update sits, or undefined when it cannot be told. It may
 * note what it learns on the way in `owners`. For this package only.
 */
export type OwnerLookup = (
  loro: LoroDoc,
  container: ContainerID,
  owners: Map<ContainerID, Owner | undefined>,
) => Owner | undefined;

/**
 * The places the operations since `vector` touched, added to `changes`; null when more than
 * `limit` places were touched; undefined when an operation cannot be placed (the diff then
 * decides). A block or connector is named by the key of the root map's operation. A container the
 * update itself creates is placed by the operation that made it, since looking up the path of each
 * of a thousand new blocks' containers takes longer than the diff; a container older than the
 * update is looked up. A container taken away since has no path and was named by the operation
 * that took it away.
 */
function changesFromOperations(
  loro: LoroDoc,
  vector: VersionVector,
  changes: { blocks: Set<string>; connectors: Set<string>; roots: Set<string> },
  limit: number,
): BoardChanges | null | undefined {
  const update = loro.exportJsonUpdates(vector, undefined, false);
  const places = new Set<ContainerID>();
  const owners = new Map<ContainerID, Owner | undefined>();
  for (const change of update.changes) {
    const peer = change.id.slice(change.id.indexOf("@") + 1);
    for (const operation of change.ops) {
      if (!places.has(operation.container)) {
        places.add(operation.container);
        if (places.size > limit) return null;
      }
      const owner = placeOperation(loro, operation, peer, owners, ownerByPath);
      if (owner === "unplaceable") return undefined;
      if (owner === undefined) continue;
      addChange(changes, [owner.root], owner.item === null ? null : { [owner.item]: true });
    }
  }
  return changes;
}

/**
 * Where an operation of `peer` landed, noting in `owners` the container it created, so the
 * operations inside that one are placed without a lookup. The one way an operation is placed, for
 * this module and for the changes since a point (changesSincePoint.ts, ADR-0712), which differ
 * only in how `lookUp` finds a container older than the update. For this package only.
 */
export function placeOperation(
  loro: LoroDoc,
  operation: UpdateOperation,
  peer: string,
  owners: Map<ContainerID, Owner | undefined>,
  lookUp: OwnerLookup,
): Owner | undefined | "unplaceable" {
  const owner = ownerOf(loro, operation, owners, lookUp);
  if (owner === undefined || owner === "unplaceable") return owner;
  const created = createdBy(operation, peer);
  if (created !== null) owners.set(created, owner);
  return owner;
}

/**
 * Where the container an operation is in sits: from the operation that created it, else as
 * `lookUp` finds it. Undefined for a container that cannot be found, and "unplaceable" for an
 * operation on a root of blocks or connectors that names no item.
 */
function ownerOf(
  loro: LoroDoc,
  operation: UpdateOperation,
  owners: Map<ContainerID, Owner | undefined>,
  lookUp: OwnerLookup,
): Owner | undefined | "unplaceable" {
  const root = rootNameOf(operation.container);
  if (root !== undefined) {
    const key = typeof operation.content === "object" && operation.content !== null
      ? Reflect.get(operation.content, "key")
      : undefined;
    // A root of blocks or connectors names the item by the key, as `boxes` names a block by its
    // box's key; any other root is just named.
    if (root === BOXES_ROOT && typeof key === "string") {
      const block = blockOfBoxKey(key);
      return block === null ? "unplaceable" : { root: "blocks", item: block };
    }
    if (root !== "blocks" && root !== "connectors") return { root, item: null };
    return typeof key === "string" ? { root, item: key } : "unplaceable";
  }
  if (owners.has(operation.container)) return owners.get(operation.container);
  const owner = lookUp(loro, operation.container, owners);
  owners.set(operation.container, owner);
  return owner;
}

/**
 * The container an operation created, or null when it created none. Only a container whose id is
 * the operation's own is taken as created by it: a text value that merely looks like a container
 * id places nothing.
 */
function createdBy(operation: UpdateOperation, peer: string): ContainerID | null {
  const value = typeof operation.content === "object" && operation.content !== null
    ? Reflect.get(operation.content, "value")
    : undefined;
  if (typeof value !== "string" || !value.startsWith(CONTAINER_VALUE)) return null;
  const child = value.slice(CONTAINER_VALUE.length);
  const made = `cid:${operation.counter}@${peer}:`;
  return isCreatedContainerId(child) && child.startsWith(made) ? child : null;
}

/**
 * Whether `text` is the id of a container made by an operation (`cid:<counter>@<peer>:<type>`),
 * not a root's.
 */
function isCreatedContainerId(text: string): text is ContainerID {
  return /^cid:\d+@\d+:[A-Za-z]+$/.test(text);
}

/**
 * Where an older container sits, looked up in the document: the root it is under and the item.
 * Undefined for a container with no path (taken away since). For this package only.
 */
export function ownerByPath(loro: LoroDoc, container: ContainerID): Owner | undefined {
  const path = loro.getPathToContainer(container);
  const root = path?.[0];
  if (typeof root !== "string") return undefined;
  const item = path?.[1];
  return { root, item: typeof item === "string" ? item : null };
}

/**
 * The name of the root container `container` is, or undefined for one that is not a root. For this
 * package only.
 */
export function rootNameOf(container: ContainerID): string | undefined {
  return /^cid:root-([^:]*):[A-Za-z]+$/.exec(container)?.[1];
}
