/**
 * @module
 * The rail stays centered in the board's height, as the reference whiteboard's does, and glides to
 * its new place when its slots change (a tool pinned or unpinned, fiveStars 02): after the draw
 * that moved it, the rail is drawn back where it was and moved to its new place over
 * `duration-base` on
 * `ease-in-out-sharp`, where the reference whiteboard jumps. A resize of the window moves it at
 * once, and reduced motion jumps.
 */
import { type RefObject, useLayoutEffect, useRef } from "react";
import { DURATION, EASING } from "@notorious/ui";
import { motionPolicy } from "@notorious/ui/motion";

/**
 * The smallest move that glides, in pixels; less is drawn where it lands.
 */
const LEAST_GLIDE = 0.5;

/**
 * The keyframes of a glide from `from` pixels above (negative) or below where the rail now is.
 */
export function glideFrames(from: number): Keyframe[] {
  return [{ transform: `translateY(${from}px)` }, { transform: "translateY(0)" }];
}

/**
 * How far the rail glides when its top moves from `before` to `after`, or null for no glide: a
 * first draw, a move smaller than half a pixel, or a reading that is not a number.
 */
export function glideDistance(before: number | null, after: number): number | null {
  if (before === null || !Number.isFinite(before) || !Number.isFinite(after)) return null;
  const distance = before - after;
  return Math.abs(distance) < LEAST_GLIDE ? null : distance;
}

/**
 * Glides `rail` to its new place whenever `slots` changes and the draw moved it.
 */
export function useRailGlide(rail: RefObject<HTMLElement | null>, slots: unknown): void {
  const top = useRef<number | null>(null);
  useLayoutEffect(() => {
    const element = rail.current;
    if (element === null) return;
    const after = element.getBoundingClientRect().top;
    const distance = glideDistance(top.current, after);
    top.current = after;
    const reduced = motionPolicy.reduced();
    if (distance === null || reduced || typeof element.animate !== "function") return;
    element.animate(glideFrames(distance), {
      duration: DURATION["duration-base"],
      easing: EASING["ease-in-out-sharp"],
    });
  }, [rail, slots]);
  // A resize moves the rail at once, and the next glide starts from where the resize left it.
  useLayoutEffect(() => {
    const remember = () => {
      const element = rail.current;
      if (element !== null) top.current = element.getBoundingClientRect().top;
    };
    addEventListener("resize", remember);
    return () => removeEventListener("resize", remember);
  }, [rail]);
}
