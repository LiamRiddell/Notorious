/**
 * @module
 * The canvas highlight (agent chat step 3, docs/features/agent-chat.md section 5.27): blocks the
 * chat points at, drawn by the overlay that draws the selection. Each block gets a halo in
 * `assistant-soft` at `selection-halo-width` outside its edge; past `MAX_HALO_BLOCKS` blocks the
 * halos would be a wall of rings, so the highlight is one outline of their bounds instead. The
 * work is the canvas's alone: nothing is drawn by React, and ten thousand ids cost one pass over
 * the index, kept until the box of one of those ids changes (the index says which, through
 * `touched`), so a change to any other block costs the highlight nothing.
 *
 * Timing (section 7.5): the halo fades in over `duration-fast`, holds for eight `duration-slow`,
 * and fades out over `duration-slow`, on `ease-standard`. With reduced motion it comes on at
 * once, holds the same time, and goes at once.
 *
 * The ids come from outside, so they are read through a schema: a name that is not an id, a list
 * longer than `MAX_HALO_IDS_READ` or a tone that is not one of `HALO_TONES` is refused, an id the
 * board does not have draws nothing, and ids are matched exactly, never folded, so a look-alike
 * name highlights nothing.
 *
 * ```mermaid
 * flowchart LR
 *   CHAT["highlight(ids, tone)"] --> READ["Read: schema, distinct ids"]
 *   READ --> PLAN["plan: boxes from the index, kept until a highlighted id changes"]
 *   PLAN -->|"200 or fewer"| RINGS["One halo each"]
 *   PLAN -->|"more"| OUTLINE["One outline of the bounds"]
 *   RINGS --> FRAME["Overlay frame: halo, alpha by time"]
 *   OUTLINE --> FRAME
 * ```
 */
import { check, list, text } from "@notorious/validation";
import { DURATION } from "@notorious/ui/motion";
import type { Rect } from "./camera.ts";

/**
 * The most blocks drawn with a halo each; more are drawn as one outline of their bounds.
 */
export const MAX_HALO_BLOCKS = 200;

/**
 * The most ids read in one call. A longer list is refused whole, never cut to a part nobody chose.
 */
export const MAX_HALO_IDS_READ = 100_000;

/**
 * The longest id read, in characters.
 */
export const MAX_HALO_ID_LENGTH = 512;

/**
 * The tones a highlight is drawn in: the agent's, `assistant-soft`.
 */
export const HALO_TONES = Object.freeze(["assistant"] as const);

/**
 * A tone a highlight is drawn in.
 */
export type HaloTone = (typeof HALO_TONES)[number];

/**
 * How long the halo holds once it is in, in milliseconds: eight `duration-slow`, the same with
 * reduced motion.
 */
export const HALO_HOLD_MS: number = DURATION["duration-slow"] * 8;

const IDS = list(text({ min: 1, max: MAX_HALO_ID_LENGTH }), { max: MAX_HALO_IDS_READ });

const NO_RECTS: readonly Rect[] = Object.freeze([]);

/**
 * What the overlay draws for a highlight now.
 */
export interface HaloPlan {
  /**
   * The boxes to ring: one for each block, or one for the bounds of all of them.
   */
  readonly rects: readonly Rect[];
  /**
   * Whether `rects` is the one outline of many blocks, not a ring for each.
   */
  readonly outline: boolean;
  /**
   * How much of the halo shows, 0 to 1.
   */
  readonly alpha: number;
}

/**
 * The fades a highlight runs on, in milliseconds, and the curve of both.
 */
export interface HaloMotion {
  readonly fadeInMs: number;
  readonly fadeOutMs: number;
  readonly ease: (progress: number) => number;
}

/**
 * Whether `tone` is a tone a highlight is drawn in.
 */
export function isHaloTone(tone: unknown): tone is HaloTone {
  return HALO_TONES.some((known) => known === tone);
}

/**
 * The distinct ids a list holds when it reads as a list of ids, or null when it does not.
 */
export function haloIdsOf(ids: unknown): ReadonlySet<string> | null {
  const read = check(IDS, ids);
  return read.ok ? new Set(read.value) : null;
}

/**
 * The bounds of `rects`, or undefined for none.
 */
function boundsOf(rects: readonly Rect[]): Rect | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  }
  return rects.length === 0 ? undefined : { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The highlight of one board.
 */
export class HaloHighlight {
  #ids: ReadonlySet<string> | null = null;
  #start = 0;
  /**
   * Whether the boxes must be read from the index again: a highlight just began, or the box of an
   * id in it changed, appeared or went.
   */
  #stale = true;
  #rects: readonly Rect[] = NO_RECTS;
  #outline = false;

  /**
   * Whether a highlight is on or fading.
   */
  get active(): boolean {
    return this.#ids !== null;
  }

  /**
   * Highlights `ids` in `tone` from `now`, in place of any highlight on. Answers whether it was
   * accepted: ids that are not a list of ids, or a tone that is not known, are refused and leave
   * the highlight as it is. An empty list takes the highlight away.
   */
  highlight(ids: unknown, tone: unknown, now: number): boolean {
    if (!isHaloTone(tone) || !Number.isFinite(now)) return false;
    const read = haloIdsOf(ids);
    if (read === null) return false;
    if (read.size === 0) {
      this.clear();
      return true;
    }
    this.#ids = read;
    this.#start = now;
    this.#stale = true;
    return true;
  }

  /**
   * Takes the highlight away at once.
   */
  clear(): void {
    this.#ids = null;
    this.#rects = NO_RECTS;
    this.#stale = true;
  }

  /**
   * Hears that the box of block `id` changed, appeared or went (null for every block, as when the
   * board is loaded again). Only an id in the highlight makes the boxes stale, found by one set
   * lookup, so a change to any other block costs nothing. Answers whether this call made them
   * stale, so the caller asks for a frame to draw the new boxes in.
   */
  touched(id: string | null): boolean {
    const ids = this.#ids;
    if (ids === null || this.#stale || (id !== null && !ids.has(id))) return false;
    this.#stale = true;
    return true;
  }

  /**
   * How long the halo holds at a constant alpha from `now`, in milliseconds, or null while its alpha
   * is changing (fading in or out) or nothing is on. The overlay needs no frame of its own for the
   * hold, only one at its end.
   */
  holdLeft(now: number, motion: HaloMotion): number | null {
    if (this.#ids === null) return null;
    const elapsed = now - this.#start;
    const hold = motion.fadeInMs + HALO_HOLD_MS;
    return elapsed >= motion.fadeInMs && elapsed < hold ? hold - elapsed : null;
  }

  /**
   * What to draw at `now`, or null when nothing is on: the highlight ends itself once it has
   * faded. `boxOf` answers a block's box without making a new one (the spatial index's `rect`),
   * and the boxes are worked out again only when `touched` said one of the highlighted ids changed.
   */
  plan(
    boxOf: (id: string) => Rect | undefined,
    now: number,
    motion: HaloMotion,
  ): HaloPlan | null {
    const ids = this.#ids;
    if (ids === null) return null;
    const alpha = this.#alphaAt(now - this.#start, motion);
    if (alpha === null) {
      this.clear();
      return null;
    }
    if (this.#stale) this.#gather(ids, boxOf);
    if (this.#rects.length === 0) {
      // Every id is gone: the highlight ends, and nothing asks for another frame.
      this.clear();
      return null;
    }
    return { rects: this.#rects, outline: this.#outline, alpha };
  }

  /**
   * How much of the halo shows `elapsed` milliseconds in, or null once it has gone.
   */
  #alphaAt(elapsed: number, motion: HaloMotion): number | null {
    const hold = motion.fadeInMs + HALO_HOLD_MS;
    if (elapsed < motion.fadeInMs) return motion.ease(elapsed / motion.fadeInMs);
    if (elapsed < hold) return 1;
    if (elapsed < hold + motion.fadeOutMs) {
      return 1 - motion.ease((elapsed - hold) / motion.fadeOutMs);
    }
    return null;
  }

  /**
   * Reads the boxes of the ids that are on the board: one each up to `MAX_HALO_BLOCKS`, else the
   * one box of their bounds. An id the board does not have is left out.
   */
  #gather(
    ids: ReadonlySet<string>,
    boxOf: (id: string) => Rect | undefined,
  ): void {
    this.#stale = false;
    const found: Rect[] = [];
    for (const id of ids) {
      const box = boxOf(id);
      if (box !== undefined) found.push(box);
    }
    this.#outline = found.length > MAX_HALO_BLOCKS;
    const bounds = this.#outline ? boundsOf(found) : undefined;
    this.#rects = bounds === undefined ? found : [bounds];
  }
}
