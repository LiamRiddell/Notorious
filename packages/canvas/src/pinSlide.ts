/**
 * @module
 * The slide of a name that pins to, or comes back from, its block's visible edge (design
 * specification 3.2, frame spec section 11): `duration-fast` on `ease-standard`, and a jump under
 * reduced motion. A pin is written whenever the camera moves it, so a slide on every write would
 * trail a pan; the slide runs only when the name changes its place in one step: it starts or ends
 * a pin, or the camera jumped (a go to, a fit) far enough that the name would otherwise vanish
 * from one place and appear in another. The slide is a web animation of the name's own transform,
 * so the style the layer writes is already the end of it and nothing is left to take away.
 */
import { DURATION, EASING, motionPolicy } from "@notorious/ui/motion";
import type { NamePin } from "./namePin.ts";

/**
 * How far in screen pixels a name's pin may move between two writes and still follow the camera
 * on its own: a pan or a glide moves it by less every frame; more is a jump.
 */
export const PIN_JUMP = 160;

/**
 * Whether a name that was pinned as `before` and now is `after` changes its place in one step: a
 * pin begins or ends, or its place moved more than `PIN_JUMP` pixels either way. Pins that are
 * not numbers never slide.
 */
export function pinSlides(before: NamePin | null, after: NamePin | null): boolean {
  if (before === null && after === null) return false;
  if (before === null || after === null) return true;
  const numbers = [before.dx, before.dy, after.dx, after.dy];
  if (!numbers.every(Number.isFinite)) return false;
  return Math.abs(after.dx - before.dx) > PIN_JUMP || Math.abs(after.dy - before.dy) > PIN_JUMP;
}

/**
 * What the layer needs of an element to slide it: the web animations API's `animate`, which a
 * test's stand-in may leave out (it then jumps).
 */
export interface Slidable {
  animate?(
    keyframes: { transform?: string; opacity?: number }[],
    options: { duration: number; easing: string },
  ): unknown;
}

/**
 * Slides `element` from the transform it had to the one it has now, over `duration-fast` on
 * `ease-standard`, unless motion is reduced or the element cannot animate.
 */
export function slideTransform(
  element: Slidable,
  from: string,
  to: string,
  reduced: () => boolean = () => motionPolicy.reduced(),
): void {
  if (from === to || from === "" || to === "" || reduced()) return;
  element.animate?.([{ transform: from }, { transform: to }], {
    duration: DURATION["duration-fast"],
    easing: EASING["ease-standard"],
  });
}
