/**
 * @module
 * The blocks that carry a mark on the overlay, kept as blocks arrive (#136, #226, #232, #1314):
 * the blocks locked in place, which draw a padlock; the blocks that link somewhere, which draw a
 * link badge; and the blocks that show reactions, which draw pills. Each frame's badges walk the
 * fewer of a set here and the blocks on screen (`takeOnScreen`), so a board where no block links
 * anywhere answers its link badges without reading a block, and one zoomed in on a few blocks
 * reads those few.
 *
 * ```mermaid
 * flowchart LR
 *   ARRIVED["A block arrives or changes"] -->|"note"| MARKS["Locked, linked, reacted"]
 *   LEFT["A block leaves"] -->|"drop"| MARKS
 *   MARKS --> FEWER["takeOnScreen: the fewer of a set and the blocks on screen"]
 *   VISIBLE["Blocks on screen"] --> FEWER
 *   FEWER --> BADGES["Padlocks, link badges, pills"]
 * ```
 */
import { blockDefinition } from "@notorious/model/blocks";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";

/**
 * Whether reaction pills are drawn on this page: false while reactions are held back for the alpha
 * (ADR-0421). Blocks keep their reactions either way; only the pills are not drawn or pressed.
 */
const PILLS = { shown: true };

/**
 * No block.
 */
const NO_BLOCKS: ReadonlySet<string> = new Set();

/**
 * Shows or hides every reaction pill on this page from the next frame drawn (ADR-0421).
 */
export function showReactionPills(shown: boolean): void {
  PILLS.shown = shown;
}

/**
 * What a block says about the marks it carries: whether it is locked in place, what it links to
 * and its reactions, and its kind, which may carry its link inside it.
 */
export type MarkedBlock =
  & Pick<SceneBlock, "id" | "locked" | "href" | "reactions">
  & Partial<Pick<SceneBlock, "kind">>;

/**
 * Whether a block's kind opens its link from a control inside it, so it carries no link badge: a
 * link card, whose address is its whole content, and a board link, which opens its board. Read
 * from the kind's definition, never its name.
 */
export function linksInside(kind: string | undefined): boolean {
  if (kind === undefined) return false;
  const fields = blockDefinition(kind)?.fields;
  return fields?.linkCard === true || fields?.target === true;
}

/**
 * The ids of the blocks that carry each mark.
 */
export class BlockMarks {
  readonly #locked = new Set<string>();
  readonly #linked = new Set<string>();
  readonly #reacted = new Set<string>();

  /**
   * The blocks locked in place (#136).
   */
  get locked(): ReadonlySet<string> {
    return this.#locked;
  }

  /**
   * The blocks that link somewhere (#226): a web page, an email address or a block link.
   */
  get linked(): ReadonlySet<string> {
    return this.#linked;
  }

  /**
   * The blocks that show reactions (#232, ADR-0184).
   */
  get reacted(): ReadonlySet<string> {
    // While the page holds reactions back (ADR-0421) no block draws pills; each keeps its own.
    return PILLS.shown ? this.#reacted : NO_BLOCKS;
  }

  /**
   * Notes the marks a block carries as it arrives, or as a patch changes it: a mark it no longer
   * carries (a link taken off, say) is taken out of its set.
   */
  note(block: MarkedBlock): void {
    mark(this.#locked, block.id, block.locked);
    mark(this.#linked, block.id, block.href !== undefined && !linksInside(block.kind));
    mark(this.#reacted, block.id, block.reactions !== undefined);
  }

  /**
   * Forgets a block that left the board.
   */
  drop(id: string): void {
    this.#locked.delete(id);
    this.#linked.delete(id);
    this.#reacted.delete(id);
  }

  /**
   * Forgets every block, for a board loaded whole.
   */
  clear(): void {
    this.#locked.clear();
    this.#linked.clear();
    this.#reacted.clear();
  }
}

/**
 * Puts `id` in `ids` when `carries`, and takes it out otherwise.
 */
function mark(ids: Set<string>, id: string, carries: boolean): void {
  if (carries) ids.add(id);
  else ids.delete(id);
}
