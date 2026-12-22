/**
 * @module
 * A block of a kind this build does not know, as a later version writes one (#1570, ADR-0357):
 * read for the page as a placeholder at its stored place and size. Only the fields every block
 * keeps the same way are read (its place, size, stacking key, frame, layer and lock), each from
 * its own field and never the whole block, so a field the later version added costs nothing and
 * reaches nothing. The block is never rewritten: a move, a lock, a key or a frame writes only its
 * own fields, and every other field stays byte for byte as the later version wrote it.
 *
 * `Board.blocks()` still reads only the kinds this build knows, so exports, search, summaries and
 * agents' reads are as they were. The page is handed the placeholder as a block of the carrier
 * kind marked `foreign`, with an empty title and text and no style, which it draws as the
 * read-only placeholder card and never as the carrier's own.
 *
 * ```mermaid
 * flowchart LR
 *   STORED["Stored map: kind hologram, x, y, w, h, hologram.depth"] --> READ["foreignBlock: place, size, z, frame, layer, lock"]
 *   READ --> PAGE["The page: a placeholder card"]
 *   PAGE -->|"move, lock, key, frame"| WRITE["Only those fields are written"]
 *   WRITE --> STORED
 * ```
 */
import { DEFAULT_LAYER_ID, isStackKey, LOCK_OWNER, NO_STYLE } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { LoroMap } from "loro-crdt";
import type { Block } from "./blocks/block.ts";
import { holdsBlocks, isBlockKind } from "./blocks/registry.ts";
import type { Board } from "./board.ts";
import { loroOf } from "./crdt.ts";
import { ITEM_ID } from "./limits.ts";
import { BoardBoxes } from "./blockBoxes.ts";

/**
 * The kind a later version's block is handed to the page as: a plain card, always shown. The
 * block is marked `foreign`, so nothing draws or edits it as one.
 */
export const FOREIGN_CARRIER = "note";

/**
 * Whether a stored kind is one this build does not know: any text that names no kind. A kind
 * that is not text at all is no block.
 */
export function isForeignKind(kind: unknown): kind is string {
  return typeof kind === "string" && !isBlockKind(kind);
}

/**
 * A stored id as one, or null for anything else.
 */
function storedId(value: unknown): string | null {
  return typeof value === "string" && ITEM_ID.test(value) ? value : null;
}

/**
 * The stored kind of block `id` of `board` when it is one this build does not know, read from the
 * kind field alone; undefined for no such block and for a block of a kind it knows. What the board
 * worker reads to keep every edit but a move, a lock, a key and a frame away from such a block.
 */
export function foreignKindOf(board: Board, id: string): string | undefined {
  if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
  const stored: unknown = loroOf(board.document).getMap("blocks").get(id);
  if (!(stored instanceof LoroMap)) return undefined;
  const kind: unknown = stored.get("kind");
  return isForeignKind(kind) ? kind : undefined;
}

/**
 * Block `id` of `board` as the page draws it when its kind is one this build does not know, or
 * undefined for no such block and for a block of a kind it knows.
 */
export function foreignBlock(board: Board, id: string): Block | undefined {
  if (typeof id !== "string" || !ITEM_ID.test(id)) return undefined;
  const stored: unknown = loroOf(board.document).getMap("blocks").get(id);
  if (!(stored instanceof LoroMap) || !isForeignKind(stored.get("kind"))) return undefined;
  return readForeign(board, id, stored);
}

/**
 * The fields every block keeps the same way, read one by one from `stored`.
 */
function readForeign(board: Board, id: string, stored: LoroMap): Block {
  const z: unknown = stored.get("z");
  const layer = storedId(stored.get("layer"));
  const locked = stored.get("locked") === true;
  const owner = check(LOCK_OWNER, stored.get("lockedBy"));
  // A frame it names is kept only while it is one, as `blocks()` keeps a parent; a later
  // version's block holds nothing, so it never closes a loop of frames.
  const parent = storedId(stored.get("parent"));
  return {
    id,
    kind: FOREIGN_CARRIER,
    ...boxOfForeign(board, id),
    title: "",
    text: "",
    parent: parent !== null && holdsBlocks(board.kindOf(parent)) ? parent : null,
    collapsed: false,
    style: NO_STYLE,
    z: typeof z === "string" && isStackKey(z) ? z : "",
    locked,
    lockedBy: locked && owner.ok ? owner.value : null,
    ...(layer === null || layer === DEFAULT_LAYER_ID ? {} : { layer }),
    foreign: true,
  };
}

/**
 * Every block of `board` of a kind this build does not know, as the page draws it, in the order
 * the board lists its blocks. Each block's kind is read from the board's kept handles, so a board
 * with none costs one look at each id.
 */
export function foreignBlocks(board: Board): Block[] {
  const found: Block[] = [];
  for (const id of board.blockIds()) {
    if (board.kindOf(id) !== undefined) continue;
    const block = foreignBlock(board, id);
    if (block !== undefined) found.push(block);
  }
  return found;
}

/**
 * A later version's block's box, from `boxes` (ADR-0414 §1), the only place a board keeps one:
 * a corner or a size that does not read there reads as the origin and the smallest size.
 */
function boxOfForeign(board: Board, id: string): { x: number; y: number; w: number; h: number } {
  const box = new BoardBoxes(loroOf(board.document)).of(id);
  return { ...(box.place ?? { x: 0, y: 0 }), ...(box.size ?? { w: 1, h: 1 }) };
}
