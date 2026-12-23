/**
 * @module
 * When a board of pictures has nothing more to read (#4008). A play that waits for a board's
 * pictures counts frames, since a hosted runner drawing 10,000 blocks in software takes a second
 * or two a frame and a limit in milliseconds ended such a run as stuck while it was only slow. That
 * count must not wait for pictures that cannot come: a board whose kind is held back (the diagrams
 * plugin, ADR-0403) or whose blocks carry no picture at all never has one to read, and waiting
 * ninety frames for it took 80 to 240 seconds on the runner, over the play's ceiling, on 22 December.
 */

/**
 * How many frames the count of pictures read must stand still before the board is taken to be done,
 * for a board whose pictures cannot all be read (a picture that fails stays failed). It counts frames
 * and not milliseconds on purpose, as above. A board that is never done ends at the play's ceiling.
 */
export const STILL_FRAMES = 90;

/**
 * How many frames in a row no block may carry a picture before the board is taken to have none to
 * read: a few, since a block's picture is attached as the scene draws it, and no more, so the wait is
 * as short as the board allows.
 */
export const BARE_FRAMES = 10;

/**
 * What one frame shows of a board's pictures: how many blocks there are, how many pictures are
 * ready, and how many blocks carry a picture of any state.
 */
export interface PictureReading {
  readonly blocks: number;
  readonly ready: number;
  readonly carrying: number;
}

/**
 * Reads a board's pictures from the state of each block's picture (undefined for a block that
 * carries none).
 */
export function readPictures(
  states: readonly (string | undefined)[],
): PictureReading {
  let ready = 0;
  let carrying = 0;
  for (const state of states) {
    if (state === undefined) continue;
    carrying += 1;
    if (state === "ready") ready += 1;
  }
  return { blocks: states.length, ready, carrying };
}

/**
 * The wait of one board: fed a reading each frame, it answers whether the board is done. Done is
 * every picture ready, the count of pictures read standing still for `STILL_FRAMES`, or no block
 * carrying a picture for `BARE_FRAMES`.
 */
export class PicturesWait {
  #last = -1;
  #still = 0;
  #bare = 0;

  /**
   * Takes in the next frame's reading; true when the board has nothing more to read.
   */
  done(reading: PictureReading): boolean {
    this.#still = reading.ready === this.#last ? this.#still + 1 : 0;
    this.#last = reading.ready;
    this.#bare = reading.carrying === 0 ? this.#bare + 1 : 0;
    return reading.ready === reading.blocks || this.#still >= STILL_FRAMES ||
      this.#bare >= BARE_FRAMES;
  }
}
