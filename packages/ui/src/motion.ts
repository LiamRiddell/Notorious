/**
 * @module
 * The motion policy (design specification 5.4, ADR-0412): the one place the app, the plugins and
 * the canvas learn whether to reduce motion and how each named motion runs. Motion is reduced when
 * the person's Reduce motion setting is On, or System and the system asks for it. The policy puts
 * `data-reduced-motion` on the page's root while it is reduced, so CSS and script agree on one
 * answer, and tells its subscribers when the answer changes, so a running surface's next motion
 * follows the setting without a reload. Nothing else reads `prefers-reduced-motion`.
 *
 * ```mermaid
 * flowchart LR
 *   OS["prefers-reduced-motion"] --> P["motionPolicy"]
 *   S["Reduce motion: System, On, Off"] --> P
 *   P -->|"data-reduced-motion"| CSS["Kit CSS"]
 *   P -->|"animateSurface()"| WA["Web Animations"]
 *   P -->|"canvasMotion()"| C["The scene"]
 * ```
 */
import { ArgumentError, fallbackWhenExpected, ignoreExpected } from "@notorious/validation/errors";
import { motion, type MotionFrame, type MotionKind } from "./motionKinds.ts";
import { DURATION, EASING } from "./motionTokens.ts";

/**
 * The Reduce motion setting's choices, the default first: follow the system, always, or never.
 */
export const REDUCE_MOTION_CHOICES = Object.freeze(["system", "on", "off"] as const);

/**
 * The Reduce motion setting.
 */
export type ReduceMotion = (typeof REDUCE_MOTION_CHOICES)[number];

/**
 * The system's answer, as `matchMedia` gives it: whether it asks for reduced motion, and its
 * change event.
 */
export interface SystemMotionQuery {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

/**
 * The page's root, where the policy marks reduced motion.
 */
export interface MotionRoot {
  toggleAttribute(name: string, force: boolean): boolean;
}

/**
 * Where the policy reads the system and marks the page: both absent on a server or in a worker.
 */
export interface MotionEnvironment {
  readonly query: SystemMotionQuery | null;
  readonly root: MotionRoot | null;
}

/**
 * The attribute the root carries while motion is reduced.
 */
export const REDUCED_MOTION_ATTRIBUTE = "data-reduced-motion";

/**
 * Whether motion is reduced and who wants to know when that changes.
 */
export class MotionPolicy {
  readonly #environment: MotionEnvironment;
  readonly #listeners = new Set<() => void>();
  #choice: ReduceMotion = "system";
  #reduced: boolean;

  /**
   * A policy over `environment`, following the system until a setting is chosen.
   */
  constructor(environment: MotionEnvironment) {
    this.#environment = environment;
    this.#reduced = environment.query?.matches === true;
    environment.query?.addEventListener("change", () => this.#update());
    environment.root?.toggleAttribute(REDUCED_MOTION_ATTRIBUTE, this.#reduced);
  }

  /**
   * True when motion is reduced. Read when a motion starts and on change, never per frame.
   */
  reduced(): boolean {
    return this.#reduced;
  }

  /**
   * The Reduce motion setting in force.
   */
  choice(): ReduceMotion {
    return this.#choice;
  }

  /**
   * Takes the person's Reduce motion setting, refusing anything that is not one of its choices.
   */
  choose(choice: unknown): void {
    if (!isReduceMotion(choice)) {
      throw new ArgumentError({ message: "Reduce motion is system, on or off", part: "page" });
    }
    this.#choice = choice;
    this.#update();
  }

  /**
   * Calls `listener` whenever the answer changes; returns what stops it.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Works the answer out again; marks the root and tells every listener when it changed.
   */
  #update(): void {
    const system = this.#environment.query?.matches === true;
    const reduced = this.#choice === "on" || (this.#choice === "system" && system);
    if (reduced === this.#reduced) return;
    this.#reduced = reduced;
    this.#environment.root?.toggleAttribute(REDUCED_MOTION_ATTRIBUTE, reduced);
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * True when `value` is one of the Reduce motion setting's choices.
 */
export function isReduceMotion(value: unknown): value is ReduceMotion {
  return REDUCE_MOTION_CHOICES.some((choice) => choice === value);
}

/**
 * The page's own environment: the system's query and the document's root, where there are any.
 */
export function pageMotionEnvironment(): MotionEnvironment {
  const query = typeof globalThis.matchMedia === "function"
    ? globalThis.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
  const root = typeof document === "undefined" ? null : document.documentElement;
  return { query, root };
}

/**
 * The page's one motion policy.
 */
export const motionPolicy: MotionPolicy = new MotionPolicy(pageMotionEnvironment());

/**
 * The part of a Web Animation the policy uses: its state, its end, and the calls that stop it
 * where it is.
 */
export interface RunningMotion {
  readonly playState: string;
  readonly finished: Promise<unknown>;
  commitStyles(): void;
  cancel(): void;
}

/**
 * What `animateSurface` animates: an element of the page, or a stand-in with the same calls.
 */
export interface AnimatedSurface {
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): RunningMotion;
  readonly style: { transformOrigin: string };
}

/**
 * Where a surface's motion comes from, and where a move starts.
 */
export interface SurfaceMotionOptions {
  /**
   * The `transform-origin` the motion grows from and returns to: the trigger's edge, the pointer.
   */
  readonly origin?: string;
  /**
   * Where a move (`toolbar.glide`, `indicator.move`, `row.move`, `header.form`) starts: the
   * element's old place as a transform from its new one.
   */
  readonly from?: MotionFrame;
  /**
   * The policy to read; the page's own unless a test gives another.
   */
  readonly policy?: MotionPolicy;
}

/**
 * The motion each surface runs now, so a new one starts from wherever the last one is.
 */
const running = new WeakMap<AnimatedSurface, RunningMotion>();

/**
 * Runs the named motion on `surface` with Web Animations and resolves when it is done, or when a
 * later motion interrupts it. Interrupt safe (5.3 rule 5): a motion started while another runs
 * commits the element's current state, cancels the old one and starts from where it is, never from
 * the old motion's start or end. Under reduced motion it runs the reduced form; a form with no
 * frames or no time leaves the surface at its end state at once.
 */
export function animateSurface(
  surface: AnimatedSurface,
  kind: MotionKind,
  options: SurfaceMotionOptions = {},
): Promise<void> {
  const specification = motion(kind);
  const form = (options.policy ?? motionPolicy).reduced() ? specification.reduced : specification;
  const interrupted = stopRunning(surface);
  const frames = framesFor(form.keyframes, options.from, interrupted);
  if (form.duration <= 0 || frames.length === 0) return Promise.resolve();
  if (options.origin !== undefined) surface.style.transformOrigin = options.origin;
  const animation = surface.animate(frames, {
    duration: form.duration,
    easing: form.easing,
    fill: "forwards",
  });
  running.set(surface, animation);
  // A motion a later one interrupts ends with an abort, which is the answer, not a failure.
  return animation.finished.then(
    () => undefined,
    (error: unknown) => fallbackWhenExpected(error, undefined, DOMException),
  );
}

/**
 * Commits the state the last motion of `surface` left and cancels it; true when it was still
 * running, so the next motion starts from where it is.
 */
function stopRunning(surface: AnimatedSurface): boolean {
  const previous = running.get(surface);
  if (previous === undefined) return false;
  running.delete(surface);
  const wasRunning = previous.playState === "running";
  try {
    previous.commitStyles();
  } catch (error) {
    // An element that is not drawn (display: none) cannot take the committed state; it has none.
    ignoreExpected(error, DOMException);
  }
  previous.cancel();
  return wasRunning;
}

/**
 * The keyframes a motion runs: from `from` when a move gives one, and from the element's current
 * state (no first frame, so the browser starts from what is drawn) when it interrupts another.
 */
function framesFor(
  keyframes: readonly MotionFrame[],
  from: MotionFrame | undefined,
  interrupted: boolean,
): Keyframe[] {
  const frames = keyframes.map((frame): Keyframe => ({ ...frame }));
  if (interrupted) return frames.slice(-1);
  if (from !== undefined && frames.length === 1) return [{ ...from }, ...frames];
  if (from === undefined && frames.length === 1) return [];
  return frames;
}

/**
 * The most items of a cascade that wait their turn; the rest arrive with the last of them.
 */
export const CASCADE_STEPS = 6;

/**
 * How long item `index` of a cascade waits: `min(index, 6)` steps of `duration-stagger`, so a
 * cascade of any length ends by 560 ms; nothing under reduced motion. Refuses an index that is not
 * a whole number from 0.
 */
export function cascadeDelay(index: number, policy: MotionPolicy = motionPolicy): number {
  if (!Number.isSafeInteger(index) || index < 0) {
    throw new ArgumentError({
      message: "a cascade's index is a whole number from 0",
      part: "page",
    });
  }
  if (policy.reduced()) return 0;
  return Math.min(index, CASCADE_STEPS) * DURATION["duration-stagger"];
}

/**
 * The numbers the scene's motion reads, from the tokens: every time in ms, and the curves as
 * functions from 0 to 1. Under reduced motion every motion's time is 0 and pan inertia is off;
 * the holds (`settleMs`) are pauses, not motion, and stay.
 */
export interface CanvasMotion {
  readonly reduced: boolean;
  readonly glideMs: number;
  readonly foldMs: number;
  readonly fitMs: number;
  readonly zoomStepMs: number;
  readonly followMs: number;
  readonly fadeMs: number;
  readonly inertiaMs: number;
  readonly settleMs: number;
  readonly easeOutSoft: (progress: number) => number;
  readonly easeOutStrong: (progress: number) => number;
  readonly easeStandard: (progress: number) => number;
  readonly easeExit: (progress: number) => number;
}

/**
 * The scene's motion now, read on start and when the policy says it changed.
 */
export function canvasMotion(policy: MotionPolicy = motionPolicy): CanvasMotion {
  const still = policy.reduced();
  const time = (ms: number) => (still ? 0 : ms);
  return Object.freeze({
    reduced: still,
    glideMs: time(DURATION["duration-base"]),
    foldMs: time(DURATION["duration-base"]),
    fitMs: time(DURATION["duration-slow"]),
    zoomStepMs: time(DURATION["duration-base"]),
    followMs: time(DURATION["duration-fast"]),
    fadeMs: time(DURATION["duration-swap"]),
    inertiaMs: time(DURATION["duration-inertia"]),
    settleMs: DURATION["duration-settle"],
    easeOutSoft: EASE_OUT_SOFT,
    easeOutStrong: EASE_OUT_STRONG,
    easeStandard: EASE_STANDARD,
    easeExit: EASE_EXIT,
  });
}

/**
 * The four numbers of a `cubic-bezier()` curve, refused when the text is anything else.
 */
export function bezierPoints(curve: string): readonly [number, number, number, number] {
  const match = /^cubic-bezier\(([\d.]+), ([-\d.]+), ([\d.]+), ([-\d.]+)\)$/.exec(curve);
  const points = match === null ? [] : match.slice(1).map(Number);
  const [x1, y1, x2, y2] = points;
  if (
    x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined ||
    !points.every(Number.isFinite) || x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1
  ) {
    throw new ArgumentError({ message: "not a cubic-bezier curve", part: "page" });
  }
  return [x1, y1, x2, y2];
}

/**
 * A `cubic-bezier()` curve as a function from progress (0 to 1) to eased progress, solved for
 * the curve's x by bisection, so it is exact to well under a pixel and allocates nothing per call.
 * Progress outside 0 to 1, or not a number, is held at the nearer end.
 */
export function cubicBezier(curve: string): (progress: number) => number {
  const [x1, y1, x2, y2] = bezierPoints(curve);
  // A cubic Bezier from 0 to 1 through the control points `first` and `second`, at `share`.
  const along = (share: number, first: number, second: number) =>
    3 * first * share * (1 - share) * (1 - share) + 3 * second * share * share * (1 - share) +
    share * share * share;
  return (progress) => {
    if (!(progress > 0)) return 0;
    if (progress >= 1) return 1;
    let low = 0;
    let high = 1;
    // Twenty halvings find the curve's t for this x to within a millionth.
    for (let step = 0; step < 20; step++) {
      const middle = (low + high) / 2;
      if (along(middle, x1, x2) < progress) low = middle;
      else high = middle;
    }
    return along((low + high) / 2, y1, y2);
  };
}

/**
 * `ease-out-soft` and `ease-standard`, built once.
 */
const EASE_OUT_SOFT = cubicBezier(EASING["ease-out-soft"]);
const EASE_STANDARD = cubicBezier(EASING["ease-standard"]);
const EASE_EXIT = cubicBezier(EASING["ease-exit"]);
const EASE_OUT_STRONG = cubicBezier(EASING["ease-out-strong"]);
