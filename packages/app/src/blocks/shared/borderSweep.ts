/**
 * @module
 * A note's border painted with a sweep of colors, still (`gradient`) or turning (`turbo`), the
 * look React Flow's Turbo Flow gives its nodes (#558, ADR-0250). The border is transparent and a
 * conic gradient shows through it from under a layer of the card's own fill, so the sweep follows
 * the card's corners at any size. The turn is one registered angle animated by the page; it is
 * drawn on screen only, so an image export draws the border solid.
 *
 * ```mermaid
 * flowchart LR
 *   STYLE["style.borderStyle:<br/>gradient or turbo"] --> CSS["Transparent border,<br/>fill layer over a conic sweep"]
 *   CSS --> STILL["gradient: angle 0"]
 *   CSS --> TURN["turbo: angle animated<br/>once every 4 seconds"]
 *   TURN --> STILLTOO["Reduced motion, or no<br/>adopted sheets: still"]
 * ```
 */
import { ignoreExpected } from "@notorious/validation/errors";
import type { CSSProperties } from "react";
import { boardColorToken } from "@notorious/ui";
import { DURATION, EASING, motionPolicy } from "@notorious/ui/motion";

/**
 * How long a turning border takes to go round once, in milliseconds.
 */
export const SWEEP_PERIOD_MS: number = DURATION["duration-sweep"];

/**
 * The thinnest a swept border is drawn, in board units: under it the colors do not show.
 */
export const MIN_SWEEP_WIDTH = 2;

/**
 * The name of the registered angle the sweep starts from, and of its animation.
 */
export const SWEEP_ANGLE = "--notorious-sweep-angle";
const SWEEP_ANIMATION = "notorious-sweep-turn";

/**
 * The colors the sweep passes through after the border's own: palette tokens, so a sweep follows
 * the theme as every board color does.
 */
const SWEEP_TOKENS = Object.freeze(["violet", "pink"] as const);

/**
 * The page's sheet that registers the angle and names the animation, adopted once: undefined
 * until tried, null where the page cannot adopt one or the viewer asks for less motion.
 */
let motion: string | null | undefined;

/**
 * The `animation` a turning border takes, or undefined where it stays still: the viewer asks for
 * reduced motion, or the page cannot adopt a stylesheet (a test, a strict content security
 * policy). The sheet that makes the angle animatable is adopted on the first ask.
 */
export function sweepAnimation(): string | undefined {
  if (motion !== undefined) return motion ?? undefined;
  motion = adoptMotion();
  return motion ?? undefined;
}

/**
 * Forgets what the page was asked, so the next ask looks again (tests).
 */
export function forgetSweepMotion(): void {
  motion = undefined;
}

/**
 * Adopts the sheet and answers the `animation` value, or null where it cannot be done.
 */
function adoptMotion(): string | null {
  if (typeof CSSStyleSheet === "undefined" || typeof document === "undefined") return null;
  if (motionPolicy.reduced()) return null;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `@property ${SWEEP_ANGLE} { syntax: "<angle>"; inherits: false; initial-value: 0deg; }` +
        `@keyframes ${SWEEP_ANIMATION} { to { ${SWEEP_ANGLE}: 360deg; } }`,
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return `${SWEEP_ANIMATION} ${SWEEP_PERIOD_MS}ms ${EASING["ease-constant"]} infinite`;
  } catch (error) {
    // A page that cannot make the sheet or its rules (a DOMException, or a TypeError where the
    // page has no adopted sheets) draws the border without the sweep.
    ignoreExpected(error, DOMException, TypeError);
    return null;
  }
}

/**
 * The sweep a border style names, or undefined for a plain line.
 */
export function sweepOf(style: string | undefined): "gradient" | "turbo" | undefined {
  return style === "gradient" || style === "turbo" ? style : undefined;
}

/**
 * The CSS stops of a sweep: the border's color, the palette's violet and pink, and the border's
 * color again, so the turn has no seam. A border with no color of its own starts at blue.
 */
export function sweepStops(ring: string | undefined): string {
  const start = ring ?? `var(--${boardColorToken("blue")})`;
  const middle = SWEEP_TOKENS.map((name) => `var(--${boardColorToken(name)})`);
  return [start, ...middle, start].join(", ");
}

/**
 * The CSS of a swept border on a card: a transparent border of at least MIN_SWEEP_WIDTH, the
 * card's fill (`fill`, a CSS color) painted inside it, and the conic sweep behind. A `turbo`
 * border also takes the turning animation where the page can run it.
 */
export function sweptBorder(
  effect: "gradient" | "turbo",
  ring: string | undefined,
  fill: string,
  width: number | undefined,
): CSSProperties {
  const thickness = Math.max(MIN_SWEEP_WIDTH, width ?? 0);
  const css: CSSProperties = {
    borderStyle: "solid",
    borderColor: "transparent",
    borderWidth: `${thickness}px`,
    background: `linear-gradient(${fill}, ${fill}) padding-box, ` +
      `conic-gradient(from var(${SWEEP_ANGLE}, 0deg), ${sweepStops(ring)}) border-box`,
  };
  const animation = effect === "turbo" ? sweepAnimation() : undefined;
  return animation === undefined ? css : { ...css, animation };
}
