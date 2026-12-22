/**
 * @module
 * The blocks that left the board and are still drawn while they fade out (#3031, ADR-0514): a
 * removed block's last picture stays for `duration-swap` on `ease-standard`, so a shape that is
 * undone can fade out as the stroke it was made from enters, and a deleted block does not blink
 * out. A departed block is only what is drawn: it is out of the board, the spatial index, the
 * selection, every hit test and every export before its fade begins. The fade itself is the ghost
 * layer's (`ContentGhosts`, kind `removed`); this keeps the block each ghost is drawn as.
 *
 * A removal that would leave more than `MOST_GHOSTS` ghosts departs none, so deleting 2,000 blocks
 * costs nothing past the removal itself, and under reduced motion every block goes at once. A block
 * that comes back with its id while it fades (an undo) fades in from the share it was at.
 *
 * ```mermaid
 * flowchart LR
 *   GONE["the board removes a block drawn on screen"] --> KEEP["keep its last block and sprite"]
 *   KEEP --> FADE["ghost from whole to 0, kind removed"]
 *   FADE -->|"after duration-swap"| LET["sprite and card let go"]
 *   FADE -->|"the block comes back"| BACK["ghost from where it is to whole"]
 * ```
 */
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { ContentGhosts, GhostMotion } from "./contentGhosts.ts";
import { MOST_GHOSTS } from "./contentGhosts.ts";

/**
 * No block departs.
 */
const NONE: ReadonlySet<string> = new Set();

/**
 * The last block of each removed block still drawn, by id.
 */
export class DepartedBlocks {
  readonly #kept = new Map<string, SceneBlock>();

  /**
   * How many blocks are drawn though the board has removed them.
   */
  get size(): number {
    return this.#kept.size;
  }

  /**
   * The block as it was drawn last, for a block that is departing; nothing for any other id.
   */
  get(id: string): SceneBlock | undefined {
    return this.#kept.get(id);
  }

  /**
   * Which of the `removed` blocks depart: those `drawn` says are on screen and not put away, all
   * of them or none. None when the view is far out (no sprites are drawn there), when motion is
   * reduced, when the clock is no number, or when they would leave more than `MOST_GHOSTS` ghosts.
   */
  choose(
    removed: readonly string[],
    drawn: (id: string) => boolean,
    ghosts: ContentGhosts,
    motion: GhostMotion,
    now: number,
    near: boolean,
  ): ReadonlySet<string> {
    if (!near || !(motion.swapMs > 0) || !Number.isFinite(now) || removed.length === 0) {
      return NONE;
    }
    const leaving = new Set(removed.filter(drawn));
    return ghosts.size + leaving.size <= MOST_GHOSTS ? leaving : NONE;
  }

  /**
   * Keeps `block`, which the board just removed, drawn and starts it fading out, answering whether
   * it does (a block that does not is let go at once); `stack` is where it stacked in the index,
   * so the fade is drawn at that place.
   */
  depart(
    block: SceneBlock,
    stack: number | undefined,
    ghosts: ContentGhosts,
    motion: GhostMotion,
    now: number,
  ): boolean {
    // A block already fading (a frame hiding it) goes on from the share it is at; one that cannot
    // fade is let go of whole, ghost and all.
    if (!ghosts.start(block.id, 0, now, motion, "removed")) {
      ghosts.drop(block.id);
      return false;
    }
    ghosts.remember(block.id, stack);
    this.#kept.set(block.id, block);
    return true;
  }

  /**
   * Takes back block `id` if it was departing, as an undo or another writer's change does: it fades
   * in from where it is. When it cannot fade (motion was reduced during the fade, or the clock is
   * no number) its ghost is dropped, so a removed ghost never stays on a live block. Answers
   * whether it was departing.
   */
  returns(id: string, ghosts: ContentGhosts, motion: GhostMotion, now: number): boolean {
    if (!this.#kept.delete(id)) return false;
    if (!ghosts.start(id, 1, now, motion)) ghosts.drop(id);
    return true;
  }

  /**
   * Lets go of block `id`, answering whether it was departing: its fade ended, or it came back.
   */
  drop(id: string): boolean {
    return this.#kept.delete(id);
  }

  /**
   * Lets go of every departed block, as a board that loads again does, answering their ids so
   * whoever drew them can let go of what it kept.
   */
  clear(): readonly string[] {
    const ids = [...this.#kept.keys()];
    this.#kept.clear();
    return ids;
  }
}
