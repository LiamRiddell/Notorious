/**
 * @module
 * The board's tags as the page shows them (#231, ADR-0123). The page keeps the board's list from
 * the core's snapshot and from each patch that changes it, and every block carrying tags is drawn
 * with its `chips`: each tag's name and palette color, in the board's order. Blocks carrying the
 * same tags share one list of chips while none of those tags changes, so the cards compare their
 * chips by identity and draw again only when a tag they show was renamed or recolored. The core
 * sends the blocks carrying a changed tag in the same patch, so they are decorated again then.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Snapshot or patch: tags"] --> SET["TagDirectory.set"]
 *   BLOCKS["Blocks carrying tag ids"] --> DECORATE["decorate: chips per set of ids, shared"]
 *   SET --> DECORATE
 *   DECORATE --> SCENE["Scene and kit cards"]
 * ```
 */
import type { SceneBlock, SceneChip } from "@notorious/canvas";
import { byTagName, type Tag } from "@notorious/protocol";

/**
 * The page's copy of the board's tags, and the chips made from them.
 */
export class TagDirectory {
  #tags: readonly Tag[] = [];
  #byId: ReadonlyMap<string, Tag> = new Map();
  /**
   * The chips made for each set of tag ids, by the ids joined, while the tags stay as they are.
   */
  #chips = new Map<string, readonly SceneChip[]>();

  /**
   * The board's tags, in name order.
   */
  get tags(): readonly Tag[] {
    return this.#tags;
  }

  /**
   * Takes the board's tags; the chips made before are made again.
   */
  set(tags: readonly Tag[]): void {
    // In the board's order, by name, whatever order they came in.
    this.#tags = tags.toSorted(byTagName);
    this.#byId = new Map(tags.map((tag) => [tag.id, tag]));
    this.#chips = new Map();
  }

  /**
   * One tag by its id, or undefined.
   */
  tag(id: string): Tag | undefined {
    return this.#byId.get(id);
  }

  /**
   * Blocks with their chips: each block carrying tags the board has gets them, shared with every
   * block carrying the same tags. The blocks come from the core, which never sends chips, so a
   * block carrying none, or only tags the board no longer has, is left as it came.
   */
  decorate<Block extends SceneBlock>(blocks: readonly Block[]): readonly Block[] {
    if (!blocks.some((block) => block.tags !== undefined)) return blocks;
    return blocks.map((block) => {
      const chips = this.#chipsOf(block.tags);
      return chips === undefined ? block : { ...block, chips };
    });
  }

  /**
   * The chips of a set of tag ids, made once while the tags stay as they are; undefined for none.
   */
  #chipsOf(ids: readonly string[] | undefined): readonly SceneChip[] | undefined {
    if (ids === undefined || ids.length === 0) return undefined;
    const key = ids.join("\n");
    const known = this.#chips.get(key);
    if (known !== undefined) return known.length === 0 ? undefined : known;
    const chips = Object.freeze(
      this.#tags.filter((tag) => ids.includes(tag.id)).map((tag) =>
        Object.freeze({ id: tag.id, name: tag.name, color: tag.color })
      ),
    );
    this.#chips.set(key, chips);
    return chips.length === 0 ? undefined : chips;
  }
}
