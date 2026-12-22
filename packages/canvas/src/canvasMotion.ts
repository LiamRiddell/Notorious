/**
 * @module
 * The scene's motion (design specification 5.4 and 5.5, #1724): the numbers its frame loop runs
 * its fades and glides on, read from the shared motion policy (`@notorious/ui/motion`,
 * ADR-0412), which is the one place that says whether to reduce motion. `sceneMotion` takes the
 * policy's `canvasMotion()` and adds `duration-fast`, which the overlay's fades run on; every
 * duration is 0 under reduced motion, so a fade lands at once and a glide jumps. It is read on
 * start and when the policy says it changed, never per frame.
 *
 * ```mermaid
 * flowchart LR
 *   POLICY["motionPolicy (ADR-0412)"] --> CANVAS["canvasMotion()"]
 *   CANVAS --> SCENE["sceneMotion()"]
 *   FAST["DURATION duration-fast"] --> SCENE
 *   SCENE --> LOOP["Scene frame loop: fades, glides, inertia"]
 * ```
 */
import { canvasMotion, DURATION, type MotionPolicy, motionPolicy } from "@notorious/ui/motion";
import type { EnterMotion } from "./blockEnters.ts";

/**
 * A curve: how far along a motion is drawn (0 to 1) at a share of its time (0 to 1).
 */
export type Ease = (progress: number) => number;

/**
 * The motion the scene runs: each duration in milliseconds, 0 when motion is reduced.
 */
export interface SceneMotion {
  /**
   * Whether motion is reduced.
   */
  readonly reduced: boolean;
  /**
   * `duration-fast`: hover, handle growth, guide fades.
   */
  readonly fastMs: number;
  /**
   * `duration-base`: zoom steps and block glides.
   */
  readonly baseMs: number;
  /**
   * `duration-slow`: fit, zoom to selection and camera glides.
   */
  readonly slowMs: number;
  /**
   * `duration-swap`: one thing standing in for another: a frame's contents fading when it hides
   * them or shows them again (#2478), a recognized line for its shape.
   */
  readonly swapMs: number;
  /**
   * `duration-inertia`: pan inertia's time constant.
   */
  readonly inertiaMs: number;
  /**
   * `ease-standard`, for state changes.
   */
  readonly standard: Ease;
  /**
   * `ease-exit`, for anything that leaves: a removed block fading out (#3031).
   */
  readonly exit: Ease;
  /**
   * `ease-out-soft`, for camera and block glides.
   */
  readonly outSoft: Ease;
  /**
   * How a new block enters (rule P4): `duration-base` on `ease-out-strong`, a fade alone over
   * `duration-fast` when motion is reduced.
   */
  readonly enter: EnterMotion;
}

/**
 * The scene's motion from `policy` now.
 */
export function sceneMotion(policy: MotionPolicy = motionPolicy): SceneMotion {
  const motion = canvasMotion(policy);
  return Object.freeze({
    reduced: motion.reduced,
    fastMs: motion.reduced ? 0 : DURATION["duration-fast"],
    baseMs: motion.zoomStepMs,
    slowMs: motion.fitMs,
    swapMs: motion.fadeMs,
    inertiaMs: motion.inertiaMs,
    standard: motion.easeStandard,
    exit: motion.easeExit,
    outSoft: motion.easeOutSoft,
    enter: Object.freeze({
      enterMs: DURATION[motion.reduced ? "duration-fast" : "duration-base"],
      outStrong: motion.easeOutStrong,
      reduced: motion.reduced,
    }),
  });
}

/**
 * The value `from` has moved towards `to` after `elapsedMs` of a motion lasting `durationMs` on
 * `ease`: `to` at once when the duration is 0 (reduced motion) or the time is up.
 */
export function easedValue(
  from: number,
  to: number,
  elapsedMs: number,
  durationMs: number,
  ease: Ease,
): number {
  if (!(durationMs > 0) || !(elapsedMs < durationMs)) return to;
  return from + (to - from) * ease(Math.max(0, elapsedMs) / durationMs);
}
