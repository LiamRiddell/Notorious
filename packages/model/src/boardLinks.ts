/**
 * @module
 * Which blocks each frame holds and which connectors touch each block, read in one pass over the
 * board's blocks and connectors (#142, ADR-0093). Asking a board either question otherwise reads
 * every block or every connector, which a command removing 2,000 blocks would do 2,000 times
 * over. The board keeps these links only while it applies one command (`Board.indexed`), when
 * nothing but its own edits can change the document, and keeps them true through its removals;
 * any other edit of a parent or a connector drops them, to be read again when next asked.
 *
 * The links hold exactly what the full reads find: a block whose `parent` is text, and a
 * connector whose end is a block's id. What they mean (a kind this build knows, a frame that
 * exists) is for the board to check, as it does when it reads every block.
 */
import { LoroMap } from "loro-crdt";
import { ITEM_ID } from "./limits.ts";

/**
 * Adds `value` to the set `map` keeps under `key`.
 */
function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  const listed = map.get(key);
  if (listed === undefined) map.set(key, new Set([value]));
  else listed.add(value);
}

/**
 * The blocks a board's frames hold and the connectors touching its blocks.
 */
export class BoardLinks {
  readonly #children = new Map<string, Set<string>>();
  readonly #touching = new Map<string, Set<string>>();

  /**
   * The links of a board's `blocks` and `connectors` maps, read once.
   */
  static read(blocks: LoroMap, connectors: LoroMap): BoardLinks {
    const links = new BoardLinks();
    for (const [key, value] of blocks.entries()) {
      if (!(value instanceof LoroMap) || !ITEM_ID.test(key)) continue;
      const parent = value.get("parent");
      if (typeof parent === "string") addTo(links.#children, parent, key);
    }
    for (const [key, value] of connectors.entries()) {
      if (!(value instanceof LoroMap)) continue;
      for (const end of [value.get("from"), value.get("to")]) {
        if (typeof end === "string") addTo(links.#touching, end, key);
      }
    }
    return links;
  }

  /**
   * The blocks whose parent is `id`, in the order they were found.
   */
  childrenOf(id: string): readonly string[] {
    return [...(this.#children.get(id) ?? [])];
  }

  /**
   * The connectors with an end on block `id`.
   */
  touching(id: string): readonly string[] {
    return [...(this.#touching.get(id) ?? [])];
  }

  /**
   * Notes that block `child` moved from frame `from` to frame `to`, or to the board for null.
   */
  moved(child: string, from: string, to: string | null): void {
    this.#children.get(from)?.delete(child);
    if (to !== null) addTo(this.#children, to, child);
  }

  /**
   * Notes that connector `id`, whose ends were `from` and `to`, is gone.
   */
  disconnected(id: string, from: unknown, to: unknown): void {
    for (const end of [from, to]) {
      if (typeof end === "string") this.#touching.get(end)?.delete(id);
    }
  }

  /**
   * Notes that block `id`, which sat in `parent` (or on the board), is gone.
   */
  removed(id: string, parent: string | null): void {
    if (parent !== null) this.#children.get(parent)?.delete(id);
    this.#touching.delete(id);
  }
}
