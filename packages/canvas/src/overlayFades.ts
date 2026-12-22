/**
 * @module
 * The overlay's fades (design specification 4.13, 4.15 and 4.17, #1724): the hover line fading
 * in and out, the selection's line and handles fading in when it appears, the handle under the
 * pointer growing, the find rings fading in when a search finds its first match (#1914), and the
 * alignment guides fading in and pulsing once when a block snaps. Each is
 * a few numbers stepped from the frame's time on `duration-fast` and `ease-standard`, so the scene
 * draws them in its frame loop with nothing allocated per frame. Reduced motion lands each at
 * once, and a handle under the pointer then changes color without growing.
 *
 * ```mermaid
 * flowchart LR
 *   DECORATIONS["Hover, selection, handle, guides"] -->|"each overlay frame"| FADES["OverlayFades.update"]
 *   FADES -->|"alphas and growth"| OVERLAY["Overlay draw"]
 *   FADES -->|"still moving"| NEXT["Ask for the next overlay frame"]
 * ```
 */
import { easedValue, type SceneMotion } from "./canvasMotion.ts";
import type { OverlayFrame } from "./overlay/overlayTypes.ts";
import type { Decorations } from "./inputDecorations.ts";

/**
 * The lowest opacity a guide pulses to when a block snaps to it, from the specification (4.15).
 */
export const GUIDE_PULSE_LOW = 0.6;

/**
 * One value fading between 0 and 1: where it started, where it is going, and when.
 */
export class Fade {
  #from = 0;
  #to = 0;
  #start = 0;
  #value = 0;

  /**
   * The value worked out by the last `step`.
   */
  get value(): number {
    return this.#value;
  }

  /**
   * Where the value is going.
   */
  get target(): number {
    return this.#to;
  }

  /**
   * Heads for `to` from wherever the value is now (interrupt safe), from `now`.
   */
  toward(to: number, now: number): void {
    if (to === this.#to) return;
    this.#from = this.#value;
    this.#to = to;
    this.#start = now;
  }

  /**
   * Puts the value at `value` at once, going nowhere.
   */
  jump(value: number): void {
    this.#from = value;
    this.#to = value;
    this.#value = value;
  }

  /**
   * Works the value out at `now`; whether it is still on its way.
   */
  step(now: number, durationMs: number, motion: SceneMotion): boolean {
    this.#value = easedValue(this.#from, this.#to, now - this.#start, durationMs, motion.standard);
    return this.#value !== this.#to;
  }
}

/**
 * What the overlay shows this frame, as the fades are given it.
 */
export interface FadeInput {
  /**
   * The block under the pointer that is outlined, or null.
   */
  readonly hover: string | null;
  /**
   * The selection, compared by identity, and whether a gesture that reshapes it (a marquee)
   * is under way, during which it does not fade in again.
   */
  readonly selection: readonly string[];
  readonly selecting: boolean;
  /**
   * The handle under the pointer or dragged, or null.
   */
  readonly handle: string | null;
  /**
   * A number that changes when the guides drawn change, 0 for none (`guideKey`).
   */
  readonly guides: number;
  /**
   * The connection dot under the pointer, as `block` and `side` joined, or null (#1726).
   */
  readonly dot?: string | null;
  /**
   * Whether the ghost of a quick create shows (#1726).
   */
  readonly ghost?: boolean;
  /**
   * Whether the find bar has matches to ring (#1914).
   */
  readonly find?: boolean;
}

/**
 * The fades of one board's overlay.
 */
export class OverlayFades {
  readonly #hover = new Fade();
  readonly #selection = new Fade();
  readonly #handle = new Fade();
  readonly #guides = new Fade();
  readonly #dot = new Fade();
  readonly #ghost = new Fade();
  readonly #find = new Fade();
  #dotKey: string | null = null;
  #hovered: string | null = null;
  #selected: readonly string[] = [];
  #handleName: string | null = null;
  #guideKey = 0;
  #pulseStart = Number.NEGATIVE_INFINITY;
  #pulse = 1;

  /**
   * The block whose hover line is drawn, which stays while its line fades out; null for none.
   */
  get hovered(): string | null {
    return this.#hover.value > 0 || this.#hover.target > 0 ? this.#hovered : null;
  }

  /**
   * The hover line's opacity, 0 to 1.
   */
  get hoverAlpha(): number {
    return this.#hover.value;
  }

  /**
   * The selection's line and handles' opacity, 0 to 1.
   */
  get selectionAlpha(): number {
    return this.#selection.value;
  }

  /**
   * The handle that grows, or null, and how far it has grown, 0 to 1 (0 under reduced motion,
   * where only its color changes).
   */
  get handle(): string | null {
    return this.#handleName;
  }

  get handleGrowth(): number {
    return this.#handle.value;
  }

  /**
   * How far the connection dot under the pointer has grown, 0 to 1 (0 under reduced motion),
   * and the ghost's opacity (#1726).
   */
  get dotGrowth(): number {
    return this.#dot.value;
  }

  get ghostAlpha(): number {
    return this.#ghost.value;
  }

  /**
   * The find rings' opacity, 0 to 1 (#1914).
   */
  get findAlpha(): number {
    return this.#find.value;
  }

  /**
   * The guides' opacity, 0 to 1, with the snap's pulse in it.
   */
  get guideAlpha(): number {
    return this.#guides.value * this.#pulse;
  }

  /**
   * Takes this frame's overlay at `now` and steps every fade; whether any is still moving, so the
   * caller asks for another overlay frame.
   */
  update(input: FadeInput, now: number, motion: SceneMotion): boolean {
    this.#takeHover(input.hover, now);
    this.#takeSelection(input, now);
    this.#takeHandle(input.handle, now, motion);
    this.#takeGuides(input.guides, now);
    this.#takeDot(input.dot ?? null, input.ghost === true, now, motion);
    this.#takeFind(input.find === true, now);
    const fast = motion.fastMs;
    let moving = this.#hover.step(now, fast, motion);
    if (this.#selection.step(now, fast, motion)) moving = true;
    if (this.#handle.step(now, fast, motion)) moving = true;
    if (this.#guides.step(now, fast, motion)) moving = true;
    if (this.#stepPulse(now, fast)) moving = true;
    if (this.#dot.step(now, fast, motion)) moving = true;
    if (this.#ghost.step(now, fast, motion)) moving = true;
    if (this.#find.step(now, fast, motion)) moving = true;
    return moving;
  }

  /**
   * A new block under the pointer starts its line from nothing; the pointer leaving fades the
   * line out on the block it was on.
   */
  #takeHover(id: string | null, now: number): void {
    if (id === null) {
      this.#hover.toward(0, now);
      return;
    }
    if (id !== this.#hovered) {
      this.#hovered = id;
      this.#hover.jump(0);
    }
    this.#hover.toward(1, now);
  }

  /**
   * The find rings fade in over `duration-fast` when the search first has matches; stepping from
   * match to match or retyping the query keeps them shown, and clearing the search drops them at
   * once, since nothing is left to ring.
   */
  #takeFind(on: boolean, now: number): void {
    if (!on) {
      this.#find.jump(0);
      return;
    }
    this.#find.toward(1, now);
  }

  /**
   * A selection that is new, outside a marquee, fades in from nothing.
   */
  #takeSelection(input: FadeInput, now: number): void {
    const { selection } = input;
    if (selection === this.#selected) return;
    const before = this.#selected;
    this.#selected = selection;
    if (selection.length === 0) {
      this.#selection.jump(0);
      return;
    }
    // The same blocks in a new list (a patch filtering it) and a marquee's growing set stay shown.
    if (input.selecting || sameSelection(before, selection)) {
      this.#selection.jump(1);
      return;
    }
    this.#selection.jump(0);
    this.#selection.toward(1, now);
  }

  /**
   * A handle under the pointer grows; under reduced motion it stays its size.
   */
  #takeHandle(name: string | null, now: number, motion: SceneMotion): void {
    if (name !== this.#handleName && name !== null) {
      this.#handleName = name;
      this.#handle.jump(0);
    }
    if (name === null) this.#handleName = null;
    this.#handle.toward(name === null || motion.reduced ? 0 : 1, now);
  }

  /**
   * A dot under the pointer grows from rest (not under reduced motion); a ghost that appears
   * fades in from nothing and goes at once.
   */
  #takeDot(key: string | null, ghost: boolean, now: number, motion: SceneMotion): void {
    if (key !== this.#dotKey) {
      this.#dotKey = key;
      this.#dot.jump(0);
    }
    this.#dot.toward(key === null || motion.reduced ? 0 : 1, now);
    if (!ghost) this.#ghost.jump(0);
    else this.#ghost.toward(1, now);
  }

  /**
   * Guides that appear fade in; guides that change while shown pulse once (a snap).
   */
  #takeGuides(key: number, now: number): void {
    if (key === this.#guideKey) return;
    const before = this.#guideKey;
    this.#guideKey = key;
    if (key === 0) {
      this.#guides.jump(0);
      return;
    }
    if (before === 0) {
      this.#guides.jump(0);
      this.#guides.toward(1, now);
      return;
    }
    this.#pulseStart = now;
  }

  /**
   * The pulse: from 1 down to GUIDE_PULSE_LOW and back over `durationMs`; whether it runs.
   */
  #stepPulse(now: number, durationMs: number): boolean {
    const elapsed = now - this.#pulseStart;
    if (!(durationMs > 0) || !(elapsed < durationMs) || elapsed < 0) {
      this.#pulse = 1;
      return false;
    }
    this.#pulse = 1 - (1 - GUIDE_PULSE_LOW) * Math.sin((Math.PI * elapsed) / durationMs);
    return true;
  }
}

/**
 * Whether two selections hold the same blocks in the same order.
 */
function sameSelection(one: readonly string[], other: readonly string[]): boolean {
  if (one.length !== other.length) return false;
  for (let index = 0; index < one.length; index++) {
    if (one[index] !== other[index]) return false;
  }
  return true;
}

/**
 * A number for a set of guides that changes when any guide moves, 0 for none, worked out with no
 * allocation: each guide's axis and position folded into a 31 bit hash.
 */
export function guideKey(
  guides: readonly { readonly axis: "x" | "y"; readonly position: number }[],
  sizes: readonly { readonly axis: "x" | "y"; readonly size: number }[] = [],
): number {
  if (guides.length === 0 && sizes.length === 0) return 0;
  let hash = 17;
  // A same-size mark (#1818) enters the key as its size, so a resize that lands on a size pulses.
  for (const mark of sizes) {
    const size = Number.isFinite(mark.size) ? Math.round(mark.size * 8) : 0;
    hash = (Math.imul(hash, 31) + size + (mark.axis === "x" ? 3 : 4)) | 0;
  }
  for (const guide of guides) {
    const position = Number.isFinite(guide.position) ? Math.round(guide.position * 8) : 0;
    hash = (Math.imul(hash, 31) + position + (guide.axis === "x" ? 1 : 2)) | 0;
  }
  // 0 means no guides, so a hash that lands on it is moved off.
  return hash === 0 ? 1 : hash;
}

/**
 * What the fades put in an overlay frame.
 */
export type FadedFrame = Pick<
  OverlayFrame,
  "selectionAlpha" | "guideAlpha" | "findAlpha" | "handle"
>;

/**
 * What the scene hands the fades each overlay frame: its decorations, the block whose hover line
 * the overlay draws (null for none, a selected or edited block, or another tool), the selection.
 */
export interface FadedInput {
  readonly decorations: Decorations;
  readonly hover: string | null;
  readonly selection: readonly string[];
  /**
   * Whether the ghost of a quick create shows this frame.
   */
  readonly ghost: boolean;
  /**
   * Whether the find bar has matches to ring (#1914).
   */
  readonly find: boolean;
}

/**
 * Steps `fades` with what the overlay shows at `now` and answers what they draw (#1724): the
 * alphas of the selection and the guides and the handle that grows, and whether any fade still
 * moves, so the scene asks for another overlay frame.
 */
export function fadedOverlay(
  fades: OverlayFades,
  input: FadedInput,
  now: number,
  motion: SceneMotion,
): {
  readonly frame: FadedFrame;
  readonly moving: boolean;
} {
  const { decorations } = input;
  const handle = decorations.handle ?? null;
  const moving = fades.update(
    {
      hover: input.hover,
      selection: input.selection,
      selecting: decorations.gesture === "marquee",
      handle,
      guides: guideKey(decorations.guides, decorations.sizes),
      dot: decorations.hoverDot === null ? null : `${decorations.hoverDot.block}
${decorations.hoverDot.side}`,
      ghost: input.ghost,
      find: input.find,
    },
    now,
    motion,
  );
  const grown = fades.handle === null || handle === null ? null : {
    name: handle,
    growth: fades.handleGrowth,
  };
  return {
    frame: {
      selectionAlpha: fades.selectionAlpha,
      guideAlpha: fades.guideAlpha,
      findAlpha: fades.findAlpha,
      handle: grown,
    },
    moving,
  };
}
