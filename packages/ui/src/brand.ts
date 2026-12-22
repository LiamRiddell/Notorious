/**
 * @module
 * The Notorious brand as data: the Clover mark, its colors and its size rules
 * (packages/ui/brand/README.md). Every place the app draws the logo builds it from here,
 * so the mark lives in one place. It returns SVG text, with no framework, so the static
 * desktop page can use it now and the React `AppMark` component can wrap it in 0.7.0.
 */
import { escapeMarkup } from "@notorious/common";
import { ArgumentError } from "@notorious/validation/errors";

/**
 * The brand colors, from brand/tokens.json.
 */
export const BRAND_COLORS = Object.freeze(
  {
    accent: "#FF5A36",
    ink: "#0A0A0A",
    white: "#FFFFFF",
    paper: "#FAFAF9",
    night: "#0E0E0E",
  } as const,
);

/**
 * The colors the mark may be drawn in. Paper and night are grounds, never the mark.
 */
export type MarkColor = "accent" | "ink" | "white";

const MARK_COLORS: readonly MarkColor[] = ["accent", "ink", "white"];

/**
 * The Clover's geometry, in the units of its 173.26 wide view box centered on zero.
 */
export const CLOVER = Object.freeze(
  {
    viewBox: "-86.63 -86.63 173.26 173.26",
    outline: "M-26.18 -52.36C-26.18 -66.82 -14.46 -78.54 0 -78.54C14.46 -78.54 26.18 -66.82 " +
      "26.18 -52.36C26.18 -37.9 37.9 -26.18 52.36 -26.18C66.82 -26.18 78.54 -14.46 78.54 0" +
      "C78.54 14.46 66.82 26.18 52.36 26.18C37.9 26.18 26.18 37.9 26.18 52.36C26.18 66.82 " +
      "14.46 78.54 0 78.54C-14.46 78.54 -26.18 66.82 -26.18 52.36C-26.18 37.9 -37.9 26.18 " +
      "-52.36 26.18C-66.82 26.18 -78.54 14.46 -78.54 0C-78.54 -14.46 -66.82 -26.18 -52.36 " +
      "-26.18C-37.9 -26.18 -26.18 -37.9 -26.18 -52.36Z",
    stroke: 16.18,
    /**
     * The center ring's radius at full size.
     */
    ringRadius: 26.18,
    /**
     * The small cut opens the ring's hole so it survives below 24 px.
     */
    smallCutRingRadius: 16.18,
  } as const,
);

/**
 * The smallest size the mark may be drawn at, in CSS pixels.
 */
export const MARK_MIN_PX = 16;
/**
 * Below this size the small cut is used.
 */
export const SMALL_CUT_BELOW_PX = 24;
/**
 * A sane upper bound, so a hostile size cannot ask for a gigantic element.
 */
export const MARK_MAX_PX = 4096;

/**
 * How to draw the mark.
 */
export interface MarkOptions {
  /**
   * Rendered width and height in CSS pixels, from 16 to 4096.
   */
  readonly size: number;
  readonly color?: MarkColor;
  /**
   * The accessible name; omit for a decorative mark beside the word "Notorious".
   */
  readonly label?: string;
}

/**
 * Raised when the mark is asked for at a size or color the brand rules do not allow.
 */
export class BrandError extends ArgumentError {
  constructor(message: string) {
    super({ message });
    this.name = "BrandError";
  }
}

/**
 * True when the size needs the small cut.
 */
export function usesSmallCut(size: number): boolean {
  return size < SMALL_CUT_BELOW_PX;
}

/**
 * Builds the Clover as SVG text, choosing the small cut below 24 px.
 */
export function markSvg(options: MarkOptions): string {
  const { size } = options;
  const color = options.color ?? "accent";
  if (typeof size !== "number" || !Number.isFinite(size)) {
    throw new BrandError("The mark's size must be a finite number of pixels.");
  }
  if (size < MARK_MIN_PX || size > MARK_MAX_PX) {
    throw new BrandError(
      `The mark is drawn between ${MARK_MIN_PX} and ${MARK_MAX_PX} px, not ${size} px.`,
    );
  }
  if (!MARK_COLORS.includes(color)) {
    throw new BrandError("The mark is drawn in accent, ink or white only.");
  }
  // Below 24 px the ring is drawn larger, so it stays visible at small sizes.
  const fill = BRAND_COLORS[color];
  const ring = usesSmallCut(size) ? CLOVER.smallCutRingRadius : CLOVER.ringRadius;
  const label = options.label;
  const a11y = label === undefined
    ? `aria-hidden="true"`
    : `role="img" aria-label="${escapeMarkup(label)}"`;
  const title = label === undefined ? "" : `<title>${escapeMarkup(label)}</title>`;
  const px = Math.round(size * 100) / 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${CLOVER.viewBox}" ` +
    `width="${px}" height="${px}" ${a11y}>${title}` +
    `<path d="${CLOVER.outline}" stroke="${fill}" stroke-width="${CLOVER.stroke}" ` +
    `fill="none" stroke-linejoin="round"/>` +
    `<circle cx="0" cy="0" r="${ring}" stroke="${fill}" stroke-width="${CLOVER.stroke}" ` +
    `fill="none"/></svg>`;
}
