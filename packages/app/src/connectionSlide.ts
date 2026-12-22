/**
 * @module
 * The connection banner's slide (design specification §4.10.2, ADR-0412): the banner comes down
 * from above the window's workspace and pushes the workspace (the canvas) down by its own height,
 * and goes back up, pushing it back. The layout changes once, at the start of an enter and at the
 * end of an exit, so the canvas is measured and resized once, never per frame; between, every part
 * moves by transform alone, the banner and everything after it in the window's flow translated
 * together over `duration-base` on `ease-out-strong` going in and `duration-swap` on `ease-exit`
 * going out, so pan, zoom and the 60 fps budget are untouched. With reduced motion nothing slides:
 * the banner is there or gone at once.
 *
 * `BannerPresence` is the machine that decides what is drawn and when: a loss that comes while the
 * banner leaves turns the slide round from where it is (never a jump), and one that goes while it
 * comes does the same.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Gone
 *   Gone --> Entering: a loss: draw, then slide in
 *   Entering --> Shown: slide done
 *   Entering --> Leaving: the loss went: reverse
 *   Shown --> Leaving: the loss went: slide out
 *   Leaving --> Entering: a loss came back: reverse
 *   Leaving --> Gone: slide done: removed with the layout
 * ```
 */
import { DURATION, EASING, motionPolicy } from "@notorious/ui/motion";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import type { ConnectionLoss } from "./connectionState.ts";

/**
 * A running animation, as far as the slide asks of it.
 */
export interface SlideAnimation {
  readonly finished: Promise<unknown>;
  reverse(): void;
  cancel(): void;
}

/**
 * An element that can animate.
 */
export interface SlideElement {
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): SlideAnimation;
}

/**
 * Which way a slide goes.
 */
export type SlideDirection = "in" | "out";

/**
 * The parts one slide moves: the banner, what follows it in the flow, and the banner's height.
 */
export interface SlideParts {
  readonly banner: SlideElement;
  readonly pushed: readonly SlideElement[];
  readonly height: number;
}

/**
 * One slide of the banner and what it pushes.
 */
export interface Slide {
  direction: SlideDirection;
  running: boolean;
  readonly finished: Promise<"done" | "stopped">;
  reverse(): void;
  cancel(): void;
}

/**
 * The most the banner is taken to be tall, in pixels: an answer past it (a failed measure) slides
 * nothing rather than throw a page of pixels.
 */
export const MOST_SLIDE_HEIGHT = 1_000;

/**
 * Whether `height` is a height a slide can use.
 */
export function slidable(height: number): boolean {
  return Number.isFinite(height) && height > 0 && height <= MOST_SLIDE_HEIGHT;
}

/**
 * The keyframes of a banner going `direction`: it slides by its own height and fades.
 */
export function bannerKeyframes(direction: SlideDirection, height: number): Keyframe[] {
  const away = { transform: `translateY(${-height}px)`, opacity: 0 };
  const here = { transform: "none", opacity: 1 };
  return direction === "in" ? [away, here] : [here, away];
}

/**
 * The keyframes of what the banner pushes going `direction`: the same slide, with no fade.
 */
export function pushedKeyframes(direction: SlideDirection, height: number): Keyframe[] {
  const away = { transform: `translateY(${-height}px)` };
  const here = { transform: "none" };
  return direction === "in" ? [away, here] : [here, away];
}

/**
 * The timing of a slide going `direction`: the enter, then the faster exit that holds its end.
 */
export function slideTiming(direction: SlideDirection): KeyframeAnimationOptions {
  return direction === "in"
    ? { duration: DURATION["duration-base"], easing: EASING["ease-out-strong"] }
    : { duration: DURATION["duration-swap"], easing: EASING["ease-exit"], fill: "forwards" };
}

/**
 * Starts a slide of `parts` going `direction`, or answers null when nothing moves (reduced motion,
 * a height that cannot be slid).
 */
export function startSlide(
  parts: SlideParts,
  direction: SlideDirection,
  reduced: boolean = motionPolicy.reduced(),
): Slide | null {
  if (reduced || !slidable(parts.height)) return null;
  const timing = slideTiming(direction);
  const animations = [
    parts.banner.animate(bannerKeyframes(direction, parts.height), timing),
    ...parts.pushed.map((part) => part.animate(pushedKeyframes(direction, parts.height), timing)),
  ];
  const lead = animations[0];
  if (lead === undefined) return null;
  // Every part's abort, when a slide is called off, is expected; none is left unhandled.
  for (const animation of animations) {
    void animation.finished.then(
      () => undefined,
      (error: unknown) => fallbackWhenExpected(error, undefined, DOMException),
    );
  }
  const slide: Slide = {
    direction,
    running: true,
    finished: lead.finished.then(
      () => "done" as const,
      // A slide called off ends with an abort, which is the answer, not a failure.
      (error: unknown) => fallbackWhenExpected(error, "stopped" as const, DOMException),
    ),
    reverse: () => {
      slide.direction = slide.direction === "in" ? "out" : "in";
      for (const animation of animations) animation.reverse();
    },
    cancel: () => {
      slide.running = false;
      for (const animation of animations) animation.cancel();
    },
  };
  void slide.finished.then(() => {
    slide.running = false;
  });
  return slide;
}

/**
 * What the machine asks of the page.
 */
export interface PresenceHost {
  /**
   * What is drawn changed: the loss now drawn, or null once the banner is gone.
   */
  readonly draw: (loss: ConnectionLoss | null) => void;
  /**
   * The parts a slide moves now, or null when the banner is not on the page.
   */
  readonly parts: () => SlideParts | null;
  /**
   * Whether the reader asks for less motion.
   */
  readonly reduced: () => boolean;
}

/**
 * Decides what the banner draws and slides as the loss comes, goes, changes and comes again.
 */
export class BannerPresence {
  readonly #host: PresenceHost;
  #drawn: ConnectionLoss | null = null;
  #entering = false;
  #leaving = false;
  #slide: Slide | null = null;

  constructor(host: PresenceHost) {
    this.#host = host;
  }

  /**
   * The loss drawn now, or null.
   */
  get drawn(): ConnectionLoss | null {
    return this.#drawn;
  }

  /**
   * Whether the banner is on its way out.
   */
  get leaving(): boolean {
    return this.#leaving;
  }

  /**
   * The loss to say changed to `loss`, or to null once everything answers again.
   */
  want(loss: ConnectionLoss | null): void {
    if (loss === null) this.#wantNone();
    else this.#wantSome(loss);
  }

  #wantSome(loss: ConnectionLoss): void {
    if (this.#drawn === null) {
      // Drawn first, so its height is known; the slide starts once it is on the page.
      this.#entering = true;
      this.#drawn = loss;
      this.#host.draw(loss);
      return;
    }
    if (this.#leaving) {
      // The loss came back while the banner left: turn the slide round from where it is.
      this.#leaving = false;
      if (this.#slide?.running === true) this.#slide.reverse();
      else this.#begin("in");
    }
    if (this.#drawn !== loss) {
      this.#drawn = loss;
      this.#host.draw(loss);
    }
  }

  #wantNone(): void {
    if (this.#drawn === null || this.#leaving) return;
    this.#leaving = true;
    this.#entering = false;
    if (this.#slide?.running === true) this.#slide.reverse();
    else this.#begin("out");
    // No slide (reduced motion, nothing to measure) is gone at once.
    if (this.#slide === null || !this.#slide.running) this.#finish();
  }

  /**
   * Called once the drawn banner is on the page: a banner that was just drawn slides in.
   */
  drawnOnPage(): void {
    if (!this.#entering) return;
    this.#entering = false;
    this.#begin("in");
  }

  /**
   * Called once what is drawn is null on the page: the animations that held the last frame end
   * with the layout that no longer has the banner, in the same frame.
   */
  removedFromPage(): void {
    this.#slide?.cancel();
    this.#slide = null;
  }

  /**
   * Called when the page goes: a slide running is called off.
   */
  dispose(): void {
    this.#slide?.cancel();
    this.#slide = null;
  }

  #begin(direction: SlideDirection): void {
    this.#slide?.cancel();
    const parts = this.#host.parts();
    this.#slide = parts === null ? null : startSlide(parts, direction, this.#host.reduced());
    const slide = this.#slide;
    if (slide === null) return;
    void slide.finished.then((outcome) => {
      if (outcome === "done" && this.#slide === slide && slide.direction === "out") this.#finish();
    });
  }

  #finish(): void {
    this.#leaving = false;
    this.#drawn = null;
    this.#host.draw(null);
  }
}
