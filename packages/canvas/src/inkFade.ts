/**
 * @module
 * The pen's line when smart drawing turns it into a shape (#1827, design specification 4.23.17):
 * the line the pen drew is held on the board when the pen lifts, and when the board says it
 * recognized the line it fades out over `duration-swap` on `ease-standard` while the shape it
 * became enters, so the one object changes into the other and never jumps. A line the board did
 * not recognize goes at once, as the drawing that replaces it arrives. Under reduced motion the
 * line goes at once either way. A line the board never answers for is let go after
 * `INK_HOLD_MS`, so nothing stays on the board. Time is given, never read, so the scene, its
 * tests and the story harness step it alike.
 *
 * ```mermaid
 * flowchart LR
 *   DRAW["pen draws"] -->|"pen lifts"| HELD["line held whole"]
 *   HELD -->|"board: recognized"| FADE["fades out over duration-swap"]
 *   HELD -->|"board: not recognized, or reduced motion"| GONE["cleared"]
 *   HELD -->|"INK_HOLD_MS with no answer"| GONE
 *   FADE --> GONE
 * ```
 */
import { PEN_WIDTH, type StrokePoint } from "@notorious/model/blocks";
import { DURATION } from "@notorious/ui/motion";
import type { BlockStyle } from "@notorious/model/blocks";
import type { Ease } from "./canvasMotion.ts";
import { freehandOutline, measuredPressure } from "./freehand.ts";
import { strokePaint } from "./inkPaint.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * How long a released line waits for the board to say what it became, in milliseconds: the
 * slowest motion's length, long past a change's round trip.
 */
export const INK_HOLD_MS: number = DURATION["duration-slow"];

/**
 * What the fade reads of the scene's motion: the length of a swap in milliseconds (0 when motion
 * is reduced) and its curve.
 */
export interface InkMotion {
  readonly swapMs: number;
  readonly standard: Ease;
}

/**
 * The layer the line is drawn on: its opacity, clearing it, and filling a polygon.
 */
export interface InkLayer {
  alpha: number;
  clear(): unknown;
  poly(points: number[], close: boolean): {
    fill(paint: { readonly color: number; readonly alpha: number }): unknown;
  };
}

/**
 * What the line is drawn in: the pen's style and the theme's colors.
 */
export interface InkLook {
  readonly style: BlockStyle;
  readonly theme: SceneTheme;
}

/**
 * The width the line is previewed at when the pen's style sets none, in board units.
 */
const PREVIEW_WIDTH = PEN_WIDTH;

/**
 * Where the line is in its life.
 */
type Phase = "none" | "drawing" | "held" | "fading";

/**
 * The pen's line, held and faded out as the board answers.
 */
export class InkFade {
  #phase: Phase = "none";
  #since = 0;

  /**
   * Whether a line is held or fading now, which the frame loop keeps asking for frames for.
   */
  get active(): boolean {
    return this.#phase === "held" || this.#phase === "fading";
  }

  /**
   * Draws the line the pen is drawing, in board units under the camera, whole and in the pen's
   * ink, anything held before it let go; or, with null, the pen lifting at `now`: a line that was
   * drawn stays, held whole, until the board says what it became, and with none the layer is
   * cleared.
   */
  preview(
    layer: InkLayer,
    points: readonly StrokePoint[] | null,
    look: InkLook,
    now: number,
  ): void {
    if (points === null && this.#phase === "drawing") {
      this.#phase = "held";
      this.#since = now;
      return;
    }
    layer.clear();
    layer.alpha = 1;
    this.#phase = points === null ? "none" : "drawing";
    if (points === null) return;
    const outline = freehandOutline(points, {
      width: look.style.borderWidth ?? PREVIEW_WIDTH,
      pressure: measuredPressure(points),
      highlighter: look.style.pen === "highlighter",
      done: false,
    });
    if (outline.length >= 6) {
      layer.poly(outline, true).fill(strokePaint({ style: look.style }, look.theme));
    }
  }

  /**
   * The board says what the held line became at `now`: a recognized line fades out over a swap, a
   * line that was not, or any line under reduced motion, goes at once. True when the line went at
   * once and the layer was cleared; false when it fades, or when none is held.
   */
  settle(recognized: boolean, now: number, motion: InkMotion, layer: InkLayer): boolean {
    if (this.#phase !== "held") return false;
    if (!recognized || !(motion.swapMs > 0)) {
      this.#let(layer);
      return true;
    }
    this.#phase = "fading";
    this.#since = now;
    return false;
  }

  /**
   * Steps the held line to `now`: lets go of one the board never answered for, fades one that is
   * fading, and answers whether either goes on, so the frame loop asks for another frame.
   */
  frame(now: number, motion: InkMotion, layer: InkLayer): boolean {
    if (this.#phase === "held") {
      if (now - this.#since >= INK_HOLD_MS || !Number.isFinite(now - this.#since)) this.#let(layer);
      return this.#phase === "held";
    }
    if (this.#phase !== "fading") return false;
    const elapsed = now - this.#since;
    if (!(elapsed < motion.swapMs) || !Number.isFinite(elapsed)) {
      this.#let(layer);
      return false;
    }
    const eased = motion.standard(Math.max(0, elapsed) / motion.swapMs);
    layer.alpha = 1 - (Number.isFinite(eased) ? Math.min(1, Math.max(0, eased)) : 1);
    return true;
  }

  /**
   * Lets go of the line: cleared and whole again for the next one.
   */
  #let(layer: InkLayer): void {
    this.#phase = "none";
    layer.clear();
    layer.alpha = 1;
  }
}
