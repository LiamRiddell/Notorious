/**
 * @module
 * The kit Sticky's tone, one of its five (amber, pink, green, blue, violet), which stories pass
 * to check the kit's own parts in each, and the paper a sticky is drawn on (ADR-0442). A sticky
 * that stores its color (#214) is drawn on that color's paper, by its card and its editor alike,
 * and one with none on light yellow, the default, so a sticky never changes color when it opens
 * for editing. The paper's token fills it with no edge, and the kit's sheet gives it its lift and
 * the wash over its lower half.
 */
import { createContext } from "react";
import {
  DEFAULT_STICKY_COLOR,
  isHexColor,
  isStickyColor,
  readStyle,
  type StickyColor,
} from "@notorious/model/blocks";
import { type CardStyle, inkStyle } from "@notorious/app/plugin";
import { STICKY } from "./stickyDefinition.ts";

/**
 * The kit Sticky's tones, in the kit's order.
 */
export const STICKY_TONES = Object.freeze(["amber", "pink", "green", "blue", "violet"] as const);

/**
 * One of the kit Sticky's tones.
 */
export type StickyTone = (typeof STICKY_TONES)[number];

/**
 * The tone stickies are drawn in when nothing says otherwise.
 */
export const DEFAULT_STICKY_TONE: StickyTone = "amber";

/**
 * A tone from outside (a story's argument), or the default for anything that is not one of the
 * kit's tones, so `__proto__` or a look-alike name never reaches the kit.
 */
export function stickyTone(value: unknown): StickyTone {
  return STICKY_TONES.find((tone) => tone === value) ?? DEFAULT_STICKY_TONE;
}

/**
 * The tone the stickies under it are drawn in.
 */
export const StickyToneContext = createContext<StickyTone>(DEFAULT_STICKY_TONE);

/**
 * The custom property a sticky color's paper is declared as, with its leading `--`:
 * `--board-sticky-light-yellow` for `light_yellow`, as `@notorious/ui` declares it (ADR-0442).
 */
export function stickyPaperVariable(name: StickyColor): string {
  return `--board-sticky-${name.replaceAll("_", "-")}`;
}

/**
 * The color a sticky's paper is as CSS, to mix an ink toward: the paper's custom property for a
 * sticky color, none or a name a sticky does not take, and the stored hex for a custom color.
 */
export function stickyPaperGround(style: unknown): string {
  const set = readStyle(STICKY, style);
  if (set.fill !== undefined && isHexColor(set.fill)) return set.fill;
  const name = isStickyColor(set.fill) ? set.fill : DEFAULT_STICKY_COLOR;
  return `var(${stickyPaperVariable(name)})`;
}

/**
 * A sticky's root style on the page drawn on its paper (ADR-0442): the card's style with its fill
 * moved to `background-color`, so the paper's wash, a background image the kit's sheet draws,
 * stays; a sticky color, or none, drawn in its paper's token with the paper's ink unless the
 * sticky names a text color of its own; a custom color as stored, with the ink the card gives it.
 * A color a sticky cannot take is read away first, so it never reaches the page.
 */
export function stickyPaperStyle(css: CardStyle, style: unknown): CardStyle {
  const set = readStyle(STICKY, style);
  const { background, ...rest } = css;
  const stored = typeof background === "string" ? background : undefined;
  if (set.fill !== undefined && isHexColor(set.fill)) {
    return stored === undefined ? rest : { ...rest, backgroundColor: stored };
  }
  const name = isStickyColor(set.fill) ? set.fill : DEFAULT_STICKY_COLOR;
  const paper = stickyPaperVariable(name);
  const ink = set.textColor === undefined ? inkStyle(`var(${paper}-ink)`) : {};
  return { ...rest, backgroundColor: `var(${paper})`, ...ink };
}
