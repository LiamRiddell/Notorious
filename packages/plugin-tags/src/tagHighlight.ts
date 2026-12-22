/**
 * @module
 * Highlighting the stickies of one or more tags (#987, ADR-0236), as the reference whiteboard's tag
 * filter: a person picks tags and every block that carries none of them is drawn faint, so the
 * matching ones stand out. The highlight is the person's own view: nothing on the board changes and
 * nothing is written. It follows the board as it changes, a sticky tagged or untagged meanwhile
 * joining or leaving it, and a tag removed from the board dropping out of the pick; with no tag
 * left, the highlight ends.
 *
 * ```mermaid
 * flowchart LR
 *   PICK["app.view.highlight_tags { tags }"] --> KEPT["Picked tags still on the board"]
 *   KEPT --> BLOCKS["Blocks carrying any of them"]
 *   BLOCKS -->|"setHighlighted"| SCENE["Every other block faint"]
 *   PATCH["A patch: tags or blocks change"] --> KEPT
 * ```
 */
import type { Tag } from "@notorious/protocol";

/**
 * The most tags one highlight picks: as many as a board's tag list shows at once.
 */
export const MAX_HIGHLIGHT_TAGS = 100;

/**
 * A block as the highlight reads it: its id and the tags it carries.
 */
export interface TaggedBlock {
  readonly id: string;
  readonly tags?: readonly string[] | undefined;
}

/**
 * What the highlight needs of the board screen.
 */
export interface TagHighlightHost {
  /**
   * The board's tags now.
   */
  tags(): readonly Tag[];
  /**
   * Every block on the board now.
   */
  blocks(): Iterable<TaggedBlock>;
  /**
   * Draws `ids` whole and every other block faint, or everything whole with null.
   */
  show(ids: readonly string[] | null): void;
  /**
   * Hears the picked tags whenever they change, empty when the highlight ends.
   */
  changed(picked: readonly Tag[]): void;
}

/**
 * The tags of `wanted` that are on the board, in the board's order, each once; ids that are no
 * tag's, and prototype-shaped names, are left out.
 */
export function keptTags(wanted: readonly string[], tags: readonly Tag[]): Tag[] {
  const asked = new Set(wanted.filter((id) => typeof id === "string"));
  return tags.filter((tag) => asked.has(tag.id)).slice(0, MAX_HIGHLIGHT_TAGS);
}

/**
 * The ids of the blocks that carry any of `picked`.
 */
export function highlightedBlocks(blocks: Iterable<TaggedBlock>, picked: readonly Tag[]): string[] {
  const wanted = new Set(picked.map((tag) => tag.id));
  const ids: string[] = [];
  for (const block of blocks) {
    if (block.tags?.some((tag) => wanted.has(tag)) === true) ids.push(block.id);
  }
  return ids;
}

/**
 * One person's tag highlight over one board.
 */
export class TagHighlight {
  readonly #host: TagHighlightHost;
  #picked: readonly Tag[] = [];

  constructor(host: TagHighlightHost) {
    this.#host = host;
  }

  /**
   * The tags picked now, empty with no highlight on.
   */
  get picked(): readonly Tag[] {
    return this.#picked;
  }

  /**
   * Highlights the blocks carrying any of the tags `ids` names; none of the board's, or an empty
   * list, ends the highlight. True when a highlight is on afterwards.
   */
  pick(ids: readonly string[]): boolean {
    this.#set(keptTags(ids, this.#host.tags()));
    return this.#picked.length > 0;
  }

  /**
   * Ends the highlight; true when one was on.
   */
  clear(): boolean {
    const was = this.#picked.length > 0;
    this.#set([]);
    return was;
  }

  /**
   * Follows a change to the board: a tag removed drops out of the pick, and the blocks are read
   * again, so one tagged or untagged meanwhile joins or leaves the highlight.
   */
  patched(): void {
    if (this.#picked.length === 0) return;
    this.#set(keptTags(this.#picked.map((tag) => tag.id), this.#host.tags()));
  }

  /**
   * Takes `picked` and draws it, telling the host when the pick itself changed.
   */
  #set(picked: readonly Tag[]): void {
    const before = this.#picked;
    this.#picked = picked;
    this.#host.show(picked.length === 0 ? null : highlightedBlocks(this.#host.blocks(), picked));
    const same = before.length === picked.length &&
      before.every((tag, at) =>
        tag.id === picked[at]?.id && tag.name === picked[at]?.name &&
        tag.color === picked[at]?.color
      );
    if (!same) this.#host.changed(picked);
  }
}
