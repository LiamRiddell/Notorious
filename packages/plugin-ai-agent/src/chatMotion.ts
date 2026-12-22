/**
 * @module
 * How the chat changes shape (agent chat step 4, docs/features/agent-chat.md sections 7.2 to 7.4):
 * the animations a change of shape runs, built only from the motion ladder's tokens and drawn only
 * with `transform`, `opacity` and `clip-path`, so nothing reflows and the canvas renderer is never
 * resized per frame. The layer lays the new shape out at once and these animations run from where
 * the old one was, so the composer, which is one element in every shape, never moves.
 *
 * - Bar to floating: the glass backplate grows by `clip-path` from the bar's rectangle to the
 *   panel's, the bar's shadow fades, then the content, the pills and the title come in on the
 *   stagger.
 * - Floating to bar: the content and the pills fade, the backplate shrinks to the bar, the shadow
 *   returns.
 * - Dock, undock and full screen: one composited layer moves by `transform` from the old rectangle
 *   to the new, the content and the pills settling in as it lands.
 * - Opening and closing from nothing: a fade. Leaving a column or full screen for the bar fades the
 *   host out, then the bar in.
 *
 * Under reduced motion every one of them is at its end state at once. A running transition can be
 * ended where it was going (`finish`), which is how a request made while one runs hurries it.
 *
 * ```mermaid
 * flowchart LR
 *   CHANGE["Shape change: from, to"] --> KIND["transitionKind"]
 *   KIND --> GROW["grow: backplate clip, shadow, content cascade"]
 *   KIND --> SHRINK["shrink: content out, backplate clip, shadow"]
 *   KIND --> MOVE["move: transform from the old rectangle"]
 *   KIND --> FADE["fade: opacity"]
 *   GROW --> RUN["TransitionRun.finish ends it at once"]
 * ```
 */
import { DURATION, EASING, OPACITY } from "@notorious/ui/motion";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { RADIUS, SIZE, SPACING } from "@notorious/ui";
import type { ChatRect } from "./chatGeometry.ts";
import type { ChatShape } from "./chatShape.ts";

/**
 * The part of a running Web Animation the chat uses.
 */
export interface RunningPart {
  readonly finished: Promise<unknown>;
  finish(): void;
  cancel(): void;
}

/**
 * What an animation runs on: an element, or a stand-in in a test.
 */
export interface Animatable {
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): RunningPart;
}

/**
 * The parts of the chat that animate. A part the shape does not draw is null.
 */
export interface ChatMotionTargets {
  /**
   * The host element, which carries the whole chat.
   */
  readonly host: Animatable;
  /**
   * The glass backplate that fills the host.
   */
  readonly backplate: Animatable;
  /**
   * The bar's shadow, a layer of its own so its fade is `opacity` only.
   */
  readonly barShadow: Animatable | null;
  /**
   * The pill groups, the content and the title: the parts that come in after the backplate.
   */
  readonly pills: Animatable | null;
  readonly content: Animatable | null;
  readonly title: Animatable | null;
}

/**
 * What a change of shape does.
 */
export type TransitionKind = "grow" | "shrink" | "move" | "fade-in" | "fade-out" | "none";

/**
 * A running transition: it ends when `finished` settles, and `finish` ends it now at its end state.
 */
export interface TransitionRun {
  readonly kind: TransitionKind;
  readonly finished: Promise<void>;
  finish(): void;
  /**
   * Takes the animations off, so the element is drawn as its own styles say; called once the
   * transition is over and the layout is the new shape's.
   */
  cancel(): void;
}

/**
 * Which transition a change from `from` to `to` runs.
 */
export function transitionKind(from: ChatShape, to: ChatShape): TransitionKind {
  if (from === to) return "none";
  if (from === "bar" && to === "floating") return "grow";
  if (from === "floating" && to === "bar") return "shrink";
  // The bar arrives with the board and leaves with it: no motion of its own (section 2.3).
  if ((from === "closed" && to === "bar") || (from === "bar" && to === "closed")) return "none";
  // The bar is a sliver and a column is tall, so scaling one into the other would smear the text;
  // from or to the bar, or from or to nothing, the chat fades instead.
  if (from === "closed" || from === "bar") return "fade-in";
  if (to === "closed" || to === "bar") return "fade-out";
  return "move";
}

/**
 * The staggered delay of step `step` of a cascade, in milliseconds.
 */
export function stagger(step: number): number {
  return step * DURATION["duration-stagger"];
}

/**
 * The `clip-path` that shows the rectangle `inner` inside `outer`, with corners of `radius` pixels.
 */
export function insetClip(outer: ChatRect, inner: ChatRect, radius: number): string {
  const top = Math.max(0, inner.y - outer.y);
  const start = Math.max(0, inner.x - outer.x);
  const end = Math.max(0, outer.x + outer.w - (inner.x + inner.w));
  const bottom = Math.max(0, outer.y + outer.h - (inner.y + inner.h));
  return `inset(${top}px ${end}px ${bottom}px ${start}px round ${radius}px)`;
}

/**
 * The options of one part's animation: its duration and curve by token name, and a delay. It holds
 * its first frame through the delay and its last after the end, until the transition is ended.
 */
function options(
  duration: keyof typeof DURATION,
  easing: keyof typeof EASING,
  delay = 0,
): KeyframeAnimationOptions {
  return { duration: DURATION[duration], easing: EASING[easing], delay, fill: "both" };
}

/**
 * Gathers the animations of one transition into a run that ends together.
 */
function gather(kind: TransitionKind, parts: readonly RunningPart[]): TransitionRun {
  const finished = Promise.all(parts.map((part) => part.finished)).then(() => undefined);
  // An animation a later one cancels rejects its promise; that is the answer, not a failure.
  const settled = finished.catch((error: unknown) =>
    fallbackWhenExpected(error, undefined, DOMException)
  );
  return {
    kind,
    finished: settled,
    finish: () => parts.forEach((part) => part.finish()),
    cancel: () => parts.forEach((part) => part.cancel()),
  };
}

/**
 * A run that has nothing to wait for: reduced motion, or a change that moves nothing.
 */
function ended(kind: TransitionKind): TransitionRun {
  return { kind, finished: Promise.resolve(), finish: () => {}, cancel: () => {} };
}

/**
 * Bar to floating (7.2).
 */
function grow(targets: ChatMotionTargets, from: ChatRect, to: ChatRect): RunningPart[] {
  const parts: RunningPart[] = [];
  // The backplate grows from the bar's rectangle to the panel's by clip, the radius with it.
  const closed = insetClip(to, from, RADIUS["radius-island"]);
  const open = insetClip(to, to, RADIUS["radius-panel-large"]);
  parts.push(
    targets.backplate.animate(
      [{ clipPath: closed }, { clipPath: open }],
      options("duration-slow", "ease-out-soft"),
    ),
  );
  if (targets.barShadow !== null) {
    parts.push(
      targets.barShadow.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        options("duration-fast", "ease-standard"),
      ),
    );
  }
  // The content, then the pills and the title, come in on the stagger once the glass has begun.
  const fade = [{ opacity: 0 }, { opacity: 1 }];
  if (targets.content !== null) {
    parts.push(
      targets.content.animate(fade, options("duration-base", "ease-standard", stagger(2))),
    );
  }
  if (targets.pills !== null) {
    parts.push(targets.pills.animate(fade, options("duration-base", "ease-standard", stagger(3))));
  }
  if (targets.title !== null) {
    const rise = `translateY(${SPACING["space-1"]}px)`;
    parts.push(
      targets.title.animate(
        [{ opacity: 0, transform: rise }, { opacity: 1, transform: "translateY(0px)" }],
        options("duration-slow", "ease-out-strong", stagger(3)),
      ),
    );
  }
  return parts;
}

/**
 * Floating to bar (7.3): the content and pills leave first, the backplate follows to the bar, and
 * the bar's shadow comes back as the backplate lands.
 */
function shrink(targets: ChatMotionTargets, from: ChatRect, to: ChatRect): RunningPart[] {
  const parts: RunningPart[] = [];
  // The content, the pills and the title go first, quickly, on the exit curve.
  const out = [{ opacity: 1 }, { opacity: 0 }];
  for (const part of [targets.content, targets.pills, targets.title]) {
    if (part !== null) parts.push(part.animate(out, options("duration-fast", "ease-exit")));
  }
  // The backplate follows, after the content has left, shrinking to the bar's rectangle.
  parts.push(
    targets.backplate.animate(
      [
        { clipPath: insetClip(from, from, RADIUS["radius-panel-large"]) },
        { clipPath: insetClip(from, to, RADIUS["radius-island"]) },
      ],
      options("duration-swap", "ease-exit", DURATION["duration-fast"]),
    ),
  );
  // The bar's shadow comes back as the backplate lands on the bar.
  if (targets.barShadow !== null) {
    parts.push(
      targets.barShadow.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        options("duration-fast", "ease-standard", DURATION["duration-swap"]),
      ),
    );
  }
  return parts;
}

/**
 * Dock, undock and full screen (7.4): the host moves from the old rectangle to the new by one
 * composited transform, and the content and the pills settle in as it lands.
 */
function travel(targets: ChatMotionTargets, from: ChatRect, to: ChatRect): RunningPart[] {
  const scaleX = to.w > 0 ? from.w / to.w : 1;
  const scaleY = to.h > 0 ? from.h / to.h : 1;
  const start = `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${scaleX}, ${scaleY})`;
  const parts: RunningPart[] = [
    targets.host.animate(
      [{ transform: start, transformOrigin: "0 0" }, { transform: "none", transformOrigin: "0 0" }],
      options("duration-base", "ease-in-out-sharp"),
    ),
  ];
  // The content and the pills settle in as the host lands. The pills are redrawn for the new shape
  // (the column offers Float where the panel offered Dock), so they never change in a single frame.
  for (const part of [targets.content, targets.pills]) {
    if (part === null) continue;
    parts.push(
      part.animate(
        [{ opacity: OPACITY["opacity-dimmed"] }, { opacity: 1 }],
        options("duration-base", "ease-standard"),
      ),
    );
  }
  return parts;
}

/**
 * Opening from nothing, or closing to it: the whole chat fades, over the small rise a menu has.
 */
function fade(targets: ChatMotionTargets, entering: boolean): RunningPart[] {
  const rise = `translateY(${SIZE["menu-enter-travel"]}px)`;
  const frames = entering
    ? [{ opacity: 0, transform: rise }, { opacity: 1, transform: "translateY(0px)" }]
    : [{ opacity: 1, transform: "translateY(0px)" }, { opacity: 0, transform: rise }];
  const timing = entering
    ? options("duration-base", "ease-out-strong")
    : options("duration-swap", "ease-exit");
  return [targets.host.animate(frames, timing)];
}

/**
 * The bar arriving after a column or full screen has left: the host fades in over `duration-base`
 * on the entrance curve, from nothing, so the bar is never drawn in a single frame. Reduced motion
 * has no arrival.
 */
export function arriveAsBar(targets: ChatMotionTargets, reduced: boolean): TransitionRun {
  if (reduced) return ended("fade-in");
  return gather("fade-in", [
    targets.host.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      options("duration-base", "ease-out-strong"),
    ),
  ]);
}

/**
 * Runs the transition from `from` to `to` on `targets`, between the rectangles `fromRect` and
 * `toRect` (the old shape's and the new one's, in the window's pixels). Under `reduced` motion, or
 * where either rectangle is unknown for a move, nothing animates: the end state is the state.
 */
export function runTransition(
  from: ChatShape,
  to: ChatShape,
  targets: ChatMotionTargets,
  rects: { readonly from: ChatRect | null; readonly to: ChatRect | null },
  reduced: boolean,
): TransitionRun {
  const kind = transitionKind(from, to);
  if (reduced || kind === "none") return ended(kind);
  const { from: before, to: after } = rects;
  if (kind === "fade-in") return gather(kind, fade(targets, true));
  if (kind === "fade-out") return gather(kind, fade(targets, false));
  if (before === null || after === null) return ended(kind);
  if (kind === "grow") return gather(kind, grow(targets, before, after));
  if (kind === "shrink") return gather(kind, shrink(targets, before, after));
  return gather(kind, travel(targets, before, after));
}
