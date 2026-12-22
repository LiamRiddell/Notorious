/**
 * @module
 * The scene's side of picking paper up (#1820): which of the blocks a drag holds are paper (a block
 * whose drawing casts a lift, the sticky) and are moved, not resized, the rise and settle of each
 * (`pickUps.ts`) on the scene's motion, and what a block at a share of its rise looks like: drawn
 * `scale-pickup` times larger about its middle, with its shadow falling `scale-pickup-shadow` times
 * as far, or, with motion reduced, the same size with the deeper shadow alone. The sprite is only
 * moved and scaled, never drawn again, so a pick up costs a transform a frame for the blocks held.
 *
 * ```mermaid
 * flowchart LR
 *   PREVIEW["the drag's preview places"] --> HELD["paper that is moved, not resized"]
 *   HELD --> RISE["PickUps: rise over duration-fast, settle over duration-base"]
 *   RISE -->|"apply"| SPRITE["scale about the middle, shadow falls farther"]
 *   RISE -->|"look"| CARD["the kit card's scale"]
 * ```
 */
import { SCALE } from "@notorious/ui/motion";
import type { BlockSprite } from "./blockSprite/blockSprite.ts";
import type { EnterLook } from "./blockEnters.ts";
import type { Rect } from "./camera.ts";
import type { SceneMotion } from "./canvasMotion.ts";
import type { PreviewPlace } from "./inputHost.ts";
import { type PickUpMotion, PickUps, pickUpScale } from "./pickUps.ts";

/**
 * The pick up's motion from the scene's: rise over `duration-fast` on `ease-out-strong`, settle
 * over `duration-base` on `ease-out-soft`, none of it under reduced motion.
 */
function motionOf(motion: SceneMotion): PickUpMotion {
  return {
    reduced: motion.reduced,
    riseMs: motion.fastMs,
    settleMs: motion.reduced ? 0 : motion.baseMs,
    rise: motion.enter.outStrong,
    settle: motion.outSoft,
  };
}

/**
 * The blocks picked up on the board, and what they look like.
 */
export class BlockPickUps {
  readonly #pickUps = new PickUps();
  readonly #isHeld: (id: string, place: PreviewPlace) => boolean;
  readonly #touch: (id: string) => void;
  #seen: ReadonlyMap<string, PreviewPlace> | null = null;
  #from: SceneMotion | null = null;
  #motion: PickUpMotion | null = null;

  /**
   * `isHeld` says whether the block `id` moved to `place` is paper picked up: one that casts a lift
   * and keeps its size; `touch` draws block `id` again, as each frame of a rise or settle asks.
   */
  constructor(isHeld: (id: string, place: PreviewPlace) => boolean, touch: (id: string) => void) {
    this.#isHeld = isHeld;
    this.#touch = touch;
  }

  /**
   * The pick up's motion for the scene's, made again only when the scene's motion changed, so a
   * frame allocates none.
   */
  #motionFor(motion: SceneMotion): PickUpMotion {
    if (this.#motion === null || this.#from !== motion) {
      this.#from = motion;
      this.#motion = motionOf(motion);
    }
    return this.#motion;
  }

  /**
   * How many blocks are rising or settling.
   */
  get size(): number {
    return this.#pickUps.size;
  }

  /**
   * One frame: the blocks `preview` holds are picked up and the others put down (only when the
   * preview changed), then every fade is moved to `now`, touching each block to draw again.
   * True while any goes on.
   */
  frame(
    preview: ReadonlyMap<string, PreviewPlace> | null,
    now: number,
    motion: SceneMotion,
  ): boolean {
    if (preview !== this.#seen) {
      this.#seen = preview;
      const held: string[] = [];
      for (const [id, place] of preview ?? []) if (this.#isHeld(id, place)) held.push(id);
      this.#pickUps.hold(held, now, this.#motionFor(motion));
    }
    this.#pickUps.step(now, this.#motionFor(motion), this.#touch);
    return this.#pickUps.size > 0;
  }

  /**
   * How a picked up block is drawn on the card layer: its scale, whole, or none while it rests.
   */
  look(id: string, now: number, motion: SceneMotion): EnterLook | undefined {
    if (!this.#pickUps.has(id)) return undefined;
    const share = this.#pickUps.shareOf(id, now, this.#motionFor(motion));
    const scale = pickUpScale(share, SCALE["scale-pickup"], motion.reduced);
    return scale === 1 ? undefined : { alpha: 1, scale };
  }

  /**
   * Scales `sprite` about its middle and lets its shadow fall farther, for the block at `box`
   * drawn now. A block that rests and was never scaled is left alone.
   */
  apply(sprite: BlockSprite, id: string, box: Rect, now: number, motion: SceneMotion): void {
    const container = sprite.container;
    const held = this.#pickUps.has(id);
    if (!held && container.scale.x === 1) return;
    const share = held ? this.#pickUps.shareOf(id, now, this.#motionFor(motion)) : 0;
    const scale = pickUpScale(share, SCALE["scale-pickup"], motion.reduced);
    container.scale.set(scale);
    // A block not turned is scaled about its middle by moving its corner; a turned one already
    // turns about its middle.
    if (container.rotation === 0) {
      container.position.set(box.x + (box.w * (1 - scale)) / 2, box.y + (box.h * (1 - scale)) / 2);
    }
    sprite.lift.deepen(share, SCALE["scale-pickup-shadow"]);
  }
}
