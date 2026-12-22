/**
 * @module
 * What the scene gives the agent chat (agent chat step 3): the highlight of blocks it points at
 * (section 5.27) and the count of the renderer's resizes, which a dock holds to one (section 7.6).
 * Held apart from the scene, which hands in only what it already has: where a block is, the
 * motion now, the time, and ways to ask for the next frame and for one after a wait.
 *
 * The highlight asks for a frame of its own only while its alpha changes (the fades). Through the
 * hold, where the alpha is constant, it asks once for the frame that ends the hold, and the scene
 * tells it which blocks changed (`blockChanged`), so ten thousand ids held with writers on cost no
 * frame and no pass over the ids.
 */
import type { Rect } from "./camera.ts";
import type { SceneMotion } from "./canvasMotion.ts";
import { HaloHighlight, type HaloPlan } from "./haloHighlight.ts";
import type { DifferencePlan } from "./overlayDifference.ts";
import { PreviewDifference } from "./previewDifference.ts";

/**
 * What the seams read of the scene.
 */
export interface ChatSeamReads {
  /**
   * Where a block is, or undefined for one the board does not draw.
   */
  rect(id: string): Rect | undefined;
  /**
   * The scene's motion now.
   */
  motion(): SceneMotion;
  /**
   * Asks for the overlay's next frame.
   */
  redraw(): void;
  /**
   * The time now, in milliseconds on the clock the highlight runs on; `performance.now` when
   * absent.
   */
  now?(): number;
  /**
   * Runs `run` once after `delayMs` milliseconds, and answers how to cancel it before then; a
   * timer when absent.
   */
  after?(delayMs: number, run: () => void): () => void;
  /**
   * Whether the camera is gliding to a view now.
   */
  gliding(): boolean;
}

/**
 * The agent chat's seams on one board.
 */
export class ChatSeams {
  readonly #reads: ChatSeamReads;
  readonly #halo = new HaloHighlight();
  readonly #difference = new PreviewDifference();
  #resizes = 0;
  #framesAsked = 0;
  /**
   * Cancels the wait for the end of the hold, or null when none is pending.
   */
  #cancelWake: (() => void) | null = null;

  constructor(reads: ChatSeamReads) {
    this.#reads = reads;
  }

  /**
   * How many times the renderer has been resized. A chat dock or undock adds exactly one,
   * however long it takes.
   */
  get renderResizes(): number {
    return this.#resizes;
  }

  /**
   * How many frames of the overlay the highlight has asked for since the seams were made: one for
   * a highlight or a change to a block it holds, one for each frame of a fade, and one at the end of
   * a hold. A held highlight asks for none, which the performance probe reads.
   */
  get framesAsked(): number {
    return this.#framesAsked;
  }

  /**
   * Whether the camera is gliding to a view now.
   */
  get gliding(): boolean {
    return this.#reads.gliding();
  }

  /**
   * Counts a resize of the renderer.
   */
  resized(): void {
    this.#resizes++;
  }

  /**
   * Highlights blocks `ids` in `tone`: a halo outside each, or one outline of their bounds past
   * 200 of them, fading in, held and fading out. Answers whether it was accepted: ids that are not
   * a list of ids and an unknown tone are refused, ids the board does not have draw nothing, and
   * an empty list takes the highlight away.
   */
  highlight(ids: unknown, tone: unknown): boolean {
    const taken = this.#halo.highlight(ids, tone, this.#now());
    if (!taken) return false;
    // A new highlight starts its timeline again, so the wait for the old one's end is void.
    this.#stopWaiting();
    this.#askForFrame();
    return true;
  }

  /**
   * Hears that block `id` changed, appeared or went (null for every block). A change to an id the
   * highlight holds asks for one frame to draw the new box; a change to any other block is ignored.
   */
  blockChanged(id: string | null): void {
    if (this.#halo.touched(id) || this.#difference.touched(id)) this.#askForFrame();
  }

  /**
   * Shows what a Code Mode preview would do (#3560): `sets` is `{ added, changed, removed }`, each
   * a list of block ids, outlined on the board and held until the next call; an empty one, or
   * anything that is not that shape, takes it away. Ids the board does not have draw nothing.
   * Answers whether the difference changed, which draws the overlay again.
   */
  showDifference(sets: unknown): boolean {
    const changed = this.#difference.set(sets);
    if (changed) this.#askForFrame();
    return changed;
  }

  /**
   * Lets go of what the seams wait on, as the scene is destroyed.
   */
  dispose(): void {
    this.#stopWaiting();
  }

  /**
   * The halo to draw in this frame. While its alpha changes (the fades) it asks for the next frame;
   * through the hold, where the alpha is constant, it asks for none and waits once for the end.
   */
  frame(): { readonly halo?: HaloPlan; readonly difference?: DifferencePlan } {
    return { ...this.#haloFrame(), ...this.#difference.frame(this.#reads.rect) };
  }

  /**
   * The halo's part of the frame.
   */
  #haloFrame(): { readonly halo?: HaloPlan } {
    if (!this.#halo.active) return {};
    const motion = this.#reads.motion();
    const now = this.#now();
    const fades = {
      fadeInMs: motion.fastMs,
      fadeOutMs: motion.slowMs,
      ease: motion.standard,
    };
    const plan = this.#halo.plan(this.#reads.rect, now, fades);
    if (plan === null) {
      this.#stopWaiting();
      return {};
    }
    const held = this.#halo.holdLeft(now, fades);
    if (held === null) this.#askForFrame();
    else this.#waitFor(held);
    return { halo: plan };
  }

  /**
   * Waits `held` milliseconds for the frame that ends the hold, unless it is already waiting. The
   * wait is a millisecond long past the end, and if it wakes early the frame it asks for waits
   * again for what is left.
   */
  #waitFor(held: number): void {
    if (this.#cancelWake !== null) return;
    this.#cancelWake = this.#after(held + 1, () => {
      this.#cancelWake = null;
      this.#askForFrame();
    });
  }

  /**
   * The time now, from the reads or the page's clock.
   */
  #now(): number {
    return this.#reads.now?.() ?? performance.now();
  }

  /**
   * Runs `run` after `delayMs`, on the reads' timer or a page timer, and answers how to cancel it.
   */
  #after(delayMs: number, run: () => void): () => void {
    if (this.#reads.after !== undefined) return this.#reads.after(delayMs, run);
    const handle = setTimeout(run, delayMs);
    return () => clearTimeout(handle);
  }

  /**
   * Asks the scene for the overlay's next frame, and counts the ask.
   */
  #askForFrame(): void {
    this.#framesAsked++;
    this.#reads.redraw();
  }

  /**
   * Cancels the wait for the end of the hold, if there is one.
   */
  #stopWaiting(): void {
    this.#cancelWake?.();
    this.#cancelWake = null;
  }
}
