/**
 * @module
 * The fade-in of an image's picture (#160, ADR-0265). An image whose picture is still being read
 * and decoded is drawn as a placeholder of its size; when the picture arrives it fades in over
 * `FADE_MS` instead of replacing the placeholder in one frame. Only a picture that arrives for an
 * image already on the board fades: an image first drawn with its picture ready, or scrolled into
 * view, shows it at once. With the reader's reduced motion setting nothing fades.
 *
 * `PictureFades` is pure and takes the clock as a parameter; the scene steps it a frame at a time
 * and the sprite multiplies its picture's opacity by `alphaOf`.
 */
import { cubicBezier, DURATION, EASING } from "@notorious/ui/motion";
import type { ScenePicture } from "./pictureLook.ts";

/**
 * How long a picture takes to fade in, in milliseconds: `duration-swap`, the time of content
 * replaced in place (the placeholder by the picture).
 */
export const FADE_MS: number = DURATION["duration-swap"];

/**
 * `ease-standard`, the curve of a state change, which the picture's fade runs on in the canvas and
 * in the close-up card alike (#1826), built once.
 */
const EASE_STANDARD = cubicBezier(EASING["ease-standard"]);

/**
 * The most pictures fading at once. A change that brings thousands of pictures together (a board
 * of 500 images read in one go) fades none past this, so it costs no frames.
 */
export const MOST_FADING = 64;

/**
 * Whether a picture that changes from `before` to `after` fades in: it arrives (ready, with a
 * decoded copy) for an image that did not show one.
 */
export function picturesFade(
  before: ScenePicture | undefined,
  after: ScenePicture | undefined,
): boolean {
  const showing = (picture: ScenePicture | undefined) =>
    picture?.state === "ready" && picture.bitmap !== null;
  return !showing(before) && showing(after);
}

/**
 * How opaque a picture is `elapsed` milliseconds into its fade: 0 at the start, 1 at `FADE_MS`,
 * between them on `ease-standard`. A clock that is not a number, or steps back, never draws it fainter than the start, and a late
 * one draws it whole.
 */
export function fadeAlpha(elapsed: number): number {
  if (Number.isNaN(elapsed) || elapsed >= FADE_MS) return 1;
  if (elapsed <= 0) return 0;
  return EASE_STANDARD(elapsed / FADE_MS);
}

/**
 * The fades under way, by block id.
 */
export class PictureFades {
  readonly #starts = new Map<string, number>();

  /**
   * How many pictures fade now.
   */
  get size(): number {
    return this.#starts.size;
  }

  /**
   * Starts block `id`'s picture fading at `now`. Refused, and the picture shown whole, past
   * `MOST_FADING`.
   */
  start(id: string, now: number): boolean {
    if (!Number.isFinite(now)) return false;
    if (!this.#starts.has(id) && this.#starts.size >= MOST_FADING) return false;
    this.#starts.set(id, now);
    return true;
  }

  /**
   * How opaque block `id`'s picture is at `now`; 1 when it does not fade.
   */
  alphaOf(id: string, now: number): number {
    const start = this.#starts.get(id);
    return start === undefined ? 1 : fadeAlpha(now - start);
  }

  /**
   * Ends block `id`'s fade, so its picture is shown whole; whether it faded.
   */
  drop(id: string): boolean {
    return this.#starts.delete(id);
  }

  /**
   * Ends every fade.
   */
  clear(): void {
    this.#starts.clear();
  }

  /**
   * Moves the fades to `now`: the blocks still fading, and the blocks whose fade finished (which
   * end here and are drawn whole one last time).
   */
  step(now: number): { fading: string[]; done: string[] } {
    const fading: string[] = [];
    const done: string[] = [];
    for (const [id, start] of this.#starts) {
      if (now - start >= FADE_MS || Number.isNaN(now)) done.push(id);
      else fading.push(id);
    }
    for (const id of done) this.#starts.delete(id);
    return { fading, done };
  }
}
