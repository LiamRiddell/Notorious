/**
 * @module
 * Blocks that glide to a new place (#510, ADR-0138): when a change from the board moves a block
 * the scene did not already show moving (a layout, align, distribute, Remove overlaps, an agent's
 * move, an undo, someone else's drop), the block is drawn sliding from where it was drawn to where
 * it now is over `duration-base` on `ease-out-soft` (design specification 5.5.3, #1730), as React
 * Flow's node position animation does between layouts. The board holds the new place at once; only
 * the drawing catches up, so a click mid-glide finds the block where the board has it, and an edit
 * never waits on it.
 *
 * A frame fitted to its contents changes its box, and the box glides too: its width and height
 * are drawn part of the way along, over the same duration and curve, while the board, the selection
 * and every hit test hold the box the board has (#2478, ADR-0492). Every other kind that is resized
 * jumps, as a drag of its handle already shows it moving.
 *
 * A move shorter than `GLIDE_LEAST` jumps, so the arrow keys' nudges stay instant, and a change
 * that moves more than `MOST_GLIDING` blocks jumps too, so a glide never costs a frame at
 * 10,000 blocks. A block moved again mid-glide carries on from where it is drawn to its newest
 * place. The duration and curve are handed in from the scene's motion (`canvasMotion.ts`), so
 * reduced motion, a duration of 0, lands every glide at once. Time is given, never read, so the
 * scene, its tests and the story harness step it the same way. A step reuses its answer's map and
 * list, so a frame of gliding blocks allocates only the places it draws.
 *
 * ```mermaid
 * flowchart LR
 *   P["patch moves a block"] --> W{"shown moving already, short, or too many?"}
 *   W -->|"yes"| J["jump"]
 *   W -->|"no"| G["glide from where it is drawn"]
 *   G --> F["each frame: eased place drawn"]
 *   F -->|"after duration-base"| L["landed: drawn where the board has it"]
 * ```
 */
import { blockDefinition } from "@notorious/model/blocks";
import type { Ease } from "./canvasMotion.ts";

/**
 * The shortest move that glides, in board units: past the arrow keys' largest nudge (10), so a
 * nudge stays instant.
 */
export const GLIDE_LEAST = 16;

/**
 * The most blocks one change glides; a change that moves more jumps, every block at once.
 */
export const MOST_GLIDING = 2_000;

/**
 * Where a block is drawn, in board units: its corner and, for a block whose box changes as it
 * glides (a frame fitted to its contents, #2478), its size. A glide with no size on one end keeps
 * the size the board has, and a place with no size draws at it.
 */
export interface GlidePoint {
  readonly x: number;
  readonly y: number;
  readonly w?: number;
  readonly h?: number;
}

/**
 * How a glide runs: its length in milliseconds (`duration-base`, 0 under reduced motion) and its
 * curve (`ease-out-soft`).
 */
export interface GlideMotion {
  readonly baseMs: number;
  readonly outSoft: Ease;
}

/**
 * One glide: from where the block was drawn to its new place, from a moment on.
 */
interface Glide {
  readonly from: GlidePoint;
  readonly to: GlidePoint;
  readonly start: number;
}

/**
 * Whether a move from `from` to `to` is long enough to glide: both points finite and at least
 * `GLIDE_LEAST` apart.
 */
export function glides(from: GlidePoint, to: GlidePoint): boolean {
  const finite = [from.x, from.y, to.x, to.y].every(Number.isFinite);
  if (!finite) return false;
  if (Math.hypot(to.x - from.x, to.y - from.y) >= GLIDE_LEAST) return true;
  // A box that changes size glides when it changes as much as a move does (#2478).
  const grown = [from.w, from.h, to.w, to.h].every((side) => Number.isFinite(side));
  return grown && Math.hypot((to.w ?? 0) - (from.w ?? 0), (to.h ?? 0) - (from.h ?? 0)) >=
      GLIDE_LEAST;
}

/**
 * Whether a block of `kind` glides when its box changes: a frame, which Fit to contents resizes
 * (#2478). Another kind resized by a command jumps, as before.
 */
function glidesSize(kind: string | undefined): boolean {
  return kind !== undefined && blockDefinition(kind)?.fields.framing === true;
}

/**
 * What one step answers: where every gliding block is drawn, and the blocks that landed.
 */
export interface GlideStep {
  readonly places: ReadonlyMap<string, GlidePoint>;
  readonly landed: readonly string[];
}

/**
 * What the scene tells a glide about a block of a patch: the block as it was, or undefined for a
 * new one, and whether a drop or a resize shows it where it lands already.
 */
export interface GlideContext {
  readonly before: (GlidePoint & { readonly w: number; readonly h: number }) | undefined;
  readonly shownAhead: boolean;
}

/**
 * The glides under way, by block id.
 */
export class BlockGlides {
  readonly #glides = new Map<string, Glide>();
  readonly #places = new Map<string, GlidePoint>();
  readonly #landed: string[] = [];

  /**
   * How many blocks glide now.
   */
  get size(): number {
    return this.#glides.size;
  }

  /**
   * Whether block `id` glides now.
   */
  has(id: string): boolean {
    return this.#glides.has(id);
  }

  /**
   * Where each block of a patch that should glide is drawn now (#510, ADR-0138): a block the patch
   * moves at least `GLIDE_LEAST` without resizing it, that no gesture or drop shows moving already.
   * None glide when motion is reduced, or when more than `MOST_GLIDING` would, so a change to
   * thousands of blocks costs no frames. `known` says what the scene knows of each block.
   */
  glidersOf(
    blocks: readonly (GlidePoint & {
      readonly id: string;
      readonly w: number;
      readonly h: number;
      readonly kind?: string;
    })[],
    motion: GlideMotion & { readonly reduced: boolean },
    known: (id: string) => GlideContext,
  ): Map<string, GlidePoint> {
    const from = new Map<string, GlidePoint>();
    const now = performance.now();
    for (const block of blocks) {
      const { before, shownAhead } = known(block.id);
      if (before === undefined) continue;
      // Only a frame glides its size; any other block resized jumps.
      const resized = before.w !== block.w || before.h !== block.h;
      if (resized && !glidesSize(block.kind)) continue;
      const drawn = this.at(block.id, now, motion) ?? before;
      if (!shownAhead && glides(drawn, block)) from.set(block.id, drawn);
    }
    if (from.size === 0 || from.size > MOST_GLIDING || motion.reduced) return new Map();
    return from;
  }

  /**
   * Starts block `id` gliding from `from` to `to` at `now`, in place of any glide it had.
   */
  start(id: string, from: GlidePoint, to: GlidePoint, now: number): void {
    this.#glides.set(id, { from: copied(from), to: copied(to), start: now });
  }

  /**
   * Where block `id` is drawn at `now`, or undefined when it does not glide.
   */
  at(id: string, now: number, motion: GlideMotion): GlidePoint | undefined {
    const glide = this.#glides.get(id);
    return glide === undefined ? undefined : placeAt(glide, now, motion);
  }

  /**
   * Ends block `id`'s glide, so it is drawn where the board has it; whether it glided.
   */
  drop(id: string): boolean {
    return this.#glides.delete(id);
  }

  /**
   * Ends every glide.
   */
  clear(): void {
    this.#glides.clear();
  }

  /**
   * Where every gliding block is drawn at `now`, and the blocks that landed by then, whose glides
   * end here. The answer's map and list are this object's own, filled again on the next step.
   */
  step(now: number, motion: GlideMotion): GlideStep {
    const places = this.#places;
    const landed = this.#landed;
    places.clear();
    landed.length = 0;
    for (const [id, glide] of this.#glides) {
      if (!(now - glide.start < motion.baseMs)) landed.push(id);
      else places.set(id, placeAt(glide, now, motion));
    }
    for (const id of landed) this.#glides.delete(id);
    return { places, landed };
  }
}

/**
 * The box a gliding block is drawn in: the glide's own place, with the size the board has when the
 * glide moves the block alone.
 */
export function boxOf(
  place: GlidePoint,
  block: { readonly w: number; readonly h: number },
): { x: number; y: number; w: number; h: number } {
  return { x: place.x, y: place.y, w: place.w ?? block.w, h: place.h ?? block.h };
}

/**
 * A place copied, its size kept only when it has one.
 */
function copied(place: GlidePoint): GlidePoint {
  return {
    x: place.x,
    y: place.y,
    ...(place.w === undefined ? {} : { w: place.w }),
    ...(place.h === undefined ? {} : { h: place.h }),
  };
}

/**
 * Where `glide` is drawn at `now`: its eased share of the way, held to its two ends, so a clock
 * that steps back never draws a block past where it started.
 */
function placeAt(glide: Glide, now: number, motion: GlideMotion): GlidePoint {
  const progress = motion.baseMs > 0 ? (now - glide.start) / motion.baseMs : 1;
  const eased = progress >= 1 || Number.isNaN(progress)
    ? 1
    : progress <= 0
    ? 0
    : motion.outSoft(progress);
  const { from, to } = glide;
  // A size is drawn only when both ends have one: a glide of a place alone leaves it as it is.
  const sized = from.w !== undefined && to.w !== undefined && from.h !== undefined &&
    to.h !== undefined;
  return {
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased,
    ...(sized ? { w: from.w + (to.w - from.w) * eased, h: from.h + (to.h - from.h) * eased } : {}),
  };
}
