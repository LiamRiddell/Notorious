/**
 * @module
 * Which blocks a chunk of a board's changes writes (ADR-0487, #2278). The vault worker holds back a
 * device's chunks from the first one that touches a plugin the device runs below the vault's floor
 * (ADR-0408 §3), and needs to tell which those are without replaying them: the chunk's version range
 * is read from its header, that range of the board's own changes is exported as JSON, which names
 * the container each operation writes, and each distinct container's path in the document says the
 * block it belongs to. A key of the `blocks` root is a block added or removed; a key of the `boxes`
 * root is a block placed or sized; a container under `blocks/<id>` is that block's own.
 */
import { type ContainerID, decodeImportBlobMeta } from "loro-crdt";
import { BOXES_ROOT, SIZE_SUFFIX } from "./blockBoxes.ts";
import { type CrdtDocument, CrdtError, loroOf } from "./crdt.ts";

/**
 * What a chunk writes of a board.
 */
export interface ChunkTouches {
  /**
   * The ids of the blocks the chunk writes.
   */
  readonly blocks: ReadonlySet<string>;
  /**
   * Whether the chunk writes a root that belongs to no block (the board's own settings, its
   * comments, its tags).
   */
  readonly other: boolean;
  /**
   * Whether the chunk writes a container the document no longer holds a place for, such as one of
   * a block removed since: its block cannot be named, so the chunk cannot be shown to touch none.
   */
  readonly unplaced: boolean;
}

/**
 * The most distinct containers one chunk may name before it is refused as larger than any chunk
 * the vault writes.
 */
const MAX_CONTAINERS = 200_000;

/**
 * The root a container id names, or null for a container that is not a root.
 */
function rootNamed(container: string): string | null {
  const match = /^cid:root-(.*):[A-Za-z]+$/.exec(container);
  return match?.[1] ?? null;
}

/**
 * The block a key of the `boxes` root places or sizes.
 */
function boxBlock(key: string): string {
  return key.endsWith(SIZE_SUFFIX) ? key.slice(0, -SIZE_SUFFIX.length) : key;
}

/**
 * The key an operation's content writes, or null when it names none (a list or text operation).
 */
function keyOf(content: unknown): string | null {
  if (typeof content !== "object" || content === null) return null;
  const key: unknown = Reflect.get(content, "key");
  return typeof key === "string" ? key : null;
}

/**
 * Whether `value` is a container id as the CRDT writes them.
 */
function isContainerId(value: string): value is ContainerID {
  return value.startsWith("cid:");
}

/**
 * What has been read of a chunk so far.
 */
interface Reading {
  readonly blocks: Set<string>;
  other: boolean;
  unplaced: boolean;
  /**
   * The path of each distinct container named, looked up once however many operations write it.
   */
  readonly placed: Map<string, readonly (string | number)[] | undefined>;
}

/**
 * Notes what one operation writes: a key of the `blocks` root is a block added or removed, a key
 * of the `boxes` root a block placed or sized, any other root no block's, and a container below a
 * root belongs to the block its path names.
 */
function note(
  reading: Reading,
  loro: ReturnType<typeof loroOf>,
  operation: { readonly container: string; readonly content: unknown },
): void {
  const root = rootNamed(operation.container);
  const key = keyOf(operation.content);
  if (root === "blocks" && key !== null) reading.blocks.add(key);
  else if (root === BOXES_ROOT && key !== null) reading.blocks.add(boxBlock(key));
  else if (root !== null) reading.other = true;
  else noteBelowRoot(reading, loro, operation.container);
}

/**
 * Notes a write to a container below a root, through the container's path in the document.
 */
function noteBelowRoot(
  reading: Reading,
  loro: ReturnType<typeof loroOf>,
  container: string,
): void {
  if (!reading.placed.has(container)) {
    if (reading.placed.size >= MAX_CONTAINERS) {
      throw new CrdtError("too_large", "a chunk names more containers than a chunk may");
    }
    reading.placed.set(
      container,
      isContainerId(container) ? loro.getPathToContainer(container) : undefined,
    );
  }
  const path = reading.placed.get(container);
  if (path === undefined) reading.unplaced = true;
  else if (path[0] === "blocks" && typeof path[1] === "string") reading.blocks.add(path[1]);
  else reading.other = true;
}

/**
 * Reads which blocks `chunk`, an update of `document`'s own changes already imported into it,
 * writes. Throws `corrupt` for bytes that are no update, and `too_large` for one that names more
 * containers than a chunk may.
 */
export function chunkTouches(document: CrdtDocument, chunk: Uint8Array): ChunkTouches {
  const reading: Reading = { blocks: new Set(), other: false, unplaced: false, placed: new Map() };
  const loro = loroOf(document);
  try {
    const meta = decodeImportBlobMeta(chunk, false);
    const update = loro.exportJsonUpdates(
      meta.partialStartVersionVector,
      meta.partialEndVersionVector,
      false,
    );
    for (const change of update.changes) {
      for (const operation of change.ops) note(reading, loro, operation);
    }
  } catch (error) {
    if (error instanceof CrdtError) throw error;
    throw new CrdtError("corrupt", "a chunk's changes could not be read", { cause: error });
  }
  return { blocks: reading.blocks, other: reading.other, unplaced: reading.unplaced };
}
