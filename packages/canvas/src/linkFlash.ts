/**
 * @module
 * The ring round blocks a link went to (#225): they ring in the selection color for
 * `FLASH_MS` and fade, or stay whole until they go with reduced motion. Held apart from the
 * scene so the timing is tested on its own.
 */
import { DURATION } from "@notorious/ui/motion";
import type { Rect } from "./camera.ts";
import type { FlashRing } from "./overlay/overlayTypes.ts";

/**
 * How long blocks a link went to are ringed for (#225), in milliseconds.
 */
export const FLASH_MS: number = DURATION["duration-flash"];

/**
 * What the flash reads of the scene.
 */
export interface LinkFlashReads {
  /**
   * Where a block is drawn, or undefined for one that is not.
   */
  rect(id: string): Rect | undefined;
  /**
   * Whether motion is reduced.
   */
  reduced(): boolean;
  /**
   * Asks for the overlay's next frame.
   */
  redraw(): void;
  /**
   * The clock, in milliseconds.
   */
  now(): number;
}

/**
 * The flash of one board.
 */
export class LinkFlash {
  readonly #reads: LinkFlashReads;
  #ids: readonly string[] = [];
  #start = 0;
  #on = false;

  constructor(reads: LinkFlashReads) {
    this.#reads = reads;
  }

  /**
   * Starts ringing blocks `ids` now, in place of any flash, and asks for a frame; none ring
   * nothing.
   */
  start(ids: readonly string[]): void {
    this.#ids = ids;
    this.#start = this.#reads.now();
    this.#on = ids.length > 0;
    this.#reads.redraw();
  }

  /**
   * The rings now, asking for the next frame while the flash goes on. It ends itself once
   * `FLASH_MS` have passed. With reduced motion the ring stays whole until it goes.
   */
  frame(): FlashRing[] {
    if (!this.#on) return [];
    const elapsed = this.#reads.now() - this.#start;
    if (!(elapsed < FLASH_MS)) {
      this.#on = false;
      return [];
    }
    const strength = this.#reads.reduced() ? 1 : 1 - elapsed / FLASH_MS;
    this.#reads.redraw();
    return this.#ids.flatMap((id) => this.#reads.rect(id) ?? []).map((rect) => ({
      rect,
      strength,
    }));
  }
}
