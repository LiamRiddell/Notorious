/**
 * @module
 * The numbers of a block's body on both sides of the 35% swap (#1838): where its title sits, how
 * large it is and where its preview tiles take their color, read from the board's drawing at 34%
 * and from the kit's card at 36%, in board units, so crossing the swap can be held to a number and
 * not to the eye. These are pure functions of what the page reads (`bodyPairPlays.ts` does the
 * reading); they import nothing of the page, so a unit test checks them.
 *
 * A body scales with the zoom, so it is held in board units: one board unit is 0.35 of a pixel at
 * the swap, so a tolerance of one unit is stricter than one pixel.
 */

/**
 * Where a title sits and how large it is, in board units: `across` is how far the title's anchor is
 * from its side of the block (from the left edge for a left aligned title, from the right edge for
 * a right aligned one, and from the middle for a centered one), `top` is the top of its glyph box
 * from the block's top, and `size` is its type size.
 */
export interface TitleAnatomy {
  readonly across: number;
  readonly top: number;
  readonly size: number;
}

/**
 * The way a title is aligned.
 */
export type TitleAlign = "left" | "center" | "right";

/**
 * A box on the screen, in pixels.
 */
export interface ScreenBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The anatomy of a title as the board's drawing places it, in board units. `across` is the title's
 * anchor from its side (`x` for a left or right aligned title) or from the block's middle (`x` less
 * half of `blockWidth`, for a centered one), so a centered title's `x` is compared, not assumed.
 * `top` is the top of the title's font box from the block's top: the texture's top, `y`, less
 * `textureAbove`, the distance Pixi's texture top lies above its font box's top (`pixiFontBox`'s
 * `above`), since the card's words are measured by their font box.
 */
export function drawingAnatomy(
  title: { readonly x: number; readonly y: number; readonly fontSize: number },
  align: TitleAlign,
  blockWidth: number,
  textureAbove = 0,
): TitleAnatomy {
  const across = align === "center" ? title.x - blockWidth / 2 : title.x;
  return { across, top: title.y - textureAbove, size: title.fontSize };
}

/**
 * The anatomy of a title as the kit's card draws it: its words' box `text` and the card's box
 * `card` on the screen at `zoom`, and the type size the card's style gives it (in board units, as
 * the card is laid out before its transform). Pixels become board units by the zoom.
 */
export function cardAnatomy(
  card: ScreenBox,
  text: ScreenBox,
  zoom: number,
  size: number,
  align: TitleAlign,
): TitleAnatomy {
  const unit = (pixels: number): number => pixels / zoom;
  const across = align === "left"
    ? text.left - card.left
    : align === "right"
    ? card.left + card.width - (text.left + text.width)
    : text.left + text.width / 2 - (card.left + card.width / 2);
  return { across: unit(across), top: unit(text.top - card.top), size };
}

/**
 * What differs between two anatomies by more than `tolerance` board units, each named with both
 * numbers; empty when they hold. A number that is not finite always differs.
 */
export function anatomyDifferences(
  under: TitleAnatomy,
  over: TitleAnatomy,
  tolerance = 1,
): string[] {
  const found: string[] = [];
  for (const name of ["across", "top", "size"] as const) {
    const one = under[name];
    const other = over[name];
    if (!Number.isFinite(one) || !Number.isFinite(other) || Math.abs(one - other) > tolerance) {
      found.push(`${name} is ${one} at 34% and ${other} at 36%`);
    }
  }
  return found;
}

/**
 * The red, green and blue of a CSS color the page computed (`rgb(...)` or `rgba(...)`), or null
 * for anything else.
 */
export function rgbOf(color: string): readonly [number, number, number] | null {
  const found = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(color.trim());
  if (found === null) return null;
  const channels = [Number(found[1]), Number(found[2]), Number(found[3])];
  return channels.every((value) => value <= 255)
    ? [channels[0] ?? 0, channels[1] ?? 0, channels[2] ?? 0]
    : null;
}

/**
 * The greatest difference of any one channel between two colors; infinity when either is no color.
 */
export function channelDistance(
  one: readonly [number, number, number] | null,
  other: readonly number[] | null,
): number {
  if (one === null || other === null) return Number.POSITIVE_INFINITY;
  const gaps = one.map((value, at) => {
    const gap = Math.abs(value - (other[at] ?? Number.NaN));
    return Number.isFinite(gap) ? gap : Number.POSITIVE_INFINITY;
  });
  return Math.max(...gaps);
}

/**
 * Where a body fitted in its box (a sticky's text, a shape's) places its first line, as the board's
 * drawing lays it out (`lineLayout`): `top` is the top of the first line's line box from the
 * block's top, `lineHeight` its height, `left` and `width` the box the lines are laid out in
 * (0 and the block's width for a sticky, the text box for a shape) and `inset` how far in from the
 * box's sides a left or right aligned line starts.
 */
export interface FittedPlace {
  readonly top: number;
  readonly lineHeight: number;
  readonly left: number;
  readonly width: number;
  readonly inset: number;
}

/**
 * The anatomy of the first line of a fitted body as the board's drawing places it, in board units
 * of the block: `across` as `drawingAnatomy`'s (from the left edge, from the right edge, or from the
 * block's middle for a centered line) and `top` the top of the line's font box. The glyphs sit in
 * the middle of their line, half the leading above the font box, as the card's `line-height` sets
 * them (`glyphDrop`), so the font box starts half of what is left of the line's height after the font
 * box (above plus below) under the line's top; with no font box measured the em box of `size` stands
 * in for it, as the drawing does.
 */
export function fittedAnatomy(
  place: FittedPlace,
  align: TitleAlign,
  blockWidth: number,
  font: {
    readonly size: number;
    readonly box: { readonly above: number; readonly below: number } | null;
  },
): TitleAnatomy {
  const tall = font.box === null ? font.size : font.box.above + font.box.below;
  const top = place.top + (place.lineHeight - tall) / 2;
  const anchor = align === "center"
    ? place.left + place.width / 2
    : align === "right"
    ? place.left + place.width - place.inset
    : place.left + place.inset;
  const across = align === "center"
    ? anchor - blockWidth / 2
    : align === "right"
    ? blockWidth - anchor
    : anchor;
  return { across, top, size: font.size };
}

/**
 * One layer of a shadow, in board units: its offset, blur and spread, and its color and opacity.
 */
export interface ShadowLook {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread: number;
  readonly color: number;
  readonly alpha: number;
}

/**
 * The longest computed `box-shadow` read, in characters; a longer one reads as no shadow.
 */
const MAX_SHADOW_TEXT = 1_000;

/**
 * The layers of a `box-shadow` the page computed (`rgba(30, 28, 20, 0.16) 0px 4px 11px 0px`, the color
 * first, layers split by commas outside brackets), in order; `none`, an inset layer, anything that
 * does not read and any text over MAX_SHADOW_TEXT characters read as none. The card is laid out in board
 * units before its transform, so the lengths are board units.
 */
export function computedShadowLayers(css: string): readonly ShadowLook[] {
  if (typeof css !== "string" || css.length > MAX_SHADOW_TEXT) return [];
  const found: ShadowLook[] = [];
  for (const part of css.split(/,(?![^(]*\))/)) {
    const text = part.trim();
    const color = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+(\d*\.?\d+))?\s*\)/
      .exec(text);
    if (color === null || /\binset\b/.test(text)) continue;
    const lengths = text.slice(color[0].length).trim().split(/\s+/).map((one) =>
      /^-?\d+(\.\d+)?(px)?$/.test(one) ? Number.parseFloat(one) : Number.NaN
    );
    const [x, y, blur = 0, spread = 0] = lengths;
    if (lengths.length < 2 || lengths.length > 4 || lengths.some(Number.isNaN)) continue;
    const channels = [color[1], color[2], color[3]].map((value) => Math.min(255, Number(value)));
    found.push({
      x: x ?? 0,
      y: y ?? 0,
      blur,
      spread,
      color: ((channels[0] ?? 0) << 16) | ((channels[1] ?? 0) << 8) | (channels[2] ?? 0),
      alpha: color[4] === undefined ? 1 : Math.min(1, Math.max(0, Number(color[4]))),
    });
  }
  return found;
}

/**
 * What differs between the shadow the board draws and the one the card casts: the layer count, then
 * each layer's offset, blur and spread by more than `length` board units, its color at all and its
 * opacity by more than `alpha`. Each is named with both numbers; empty when the two agree.
 */
export function shadowDifferences(
  under: readonly ShadowLook[],
  over: readonly ShadowLook[],
  tolerance: { readonly length: number; readonly alpha: number } = { length: 0.5, alpha: 0.01 },
): string[] {
  if (under.length !== over.length) {
    return [`${under.length} layers at 34% and ${over.length} at 36%`];
  }
  const found: string[] = [];
  under.forEach((one, at) => {
    const other = over[at];
    if (other === undefined) return;
    for (const name of ["x", "y", "blur", "spread"] as const) {
      if (!(Math.abs(one[name] - other[name]) <= tolerance.length)) {
        found.push(`layer ${at} ${name} is ${one[name]} at 34% and ${other[name]} at 36%`);
      }
    }
    if (one.color !== other.color) {
      found.push(`layer ${at} color is ${one.color} at 34% and ${other.color} at 36%`);
    }
    if (!(Math.abs(one.alpha - other.alpha) <= tolerance.alpha)) {
      found.push(`layer ${at} opacity is ${one.alpha} at 34% and ${other.alpha} at 36%`);
    }
  });
  return found;
}

/**
 * The error function, to 1.5e-7 (Abramowitz and Stegun 7.1.26).
 */
function erf(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value);
  const step = 1 / (1 + 0.3275911 * x);
  const poly = ((((1.061405429 * step - 1.453152027) * step) + 1.421413741) * step - 0.284496736) *
      step + 0.254829592;
  return sign * (1 - poly * step * Math.exp(-x * x));
}

/**
 * The opacity a shadow has at `distance` board units straight out from the middle of a paper's
 * edge, where a CSS `box-shadow` blur of `blur` is a Gaussian of sigma `blur / 2` over the shadow
 * box's edge: a layer's opacity times the share of the Gaussian still inside the box, with the
 * layer's `offset` toward that side and its `spread` moving the edge out. Layers lie over each
 * other. This is what the board's picture of the lift is held to, pixel by pixel, since a drawn
 * shadow can have the token's numbers and still draw a twentieth of its opacity. A distance that is
 * not a number is no shadow.
 */
export function shadowOpacityAt(
  layers: readonly { readonly blur: number; readonly spread: number; readonly alpha: number }[],
  offsets: readonly number[],
  distance: number,
): number {
  if (!Number.isFinite(distance)) return 0;
  let clear = 1;
  layers.forEach((layer, at) => {
    const edge = (offsets[at] ?? 0) + layer.spread - distance;
    const sigma = Math.max(layer.blur / 2, 1e-6);
    const share = 0.5 * (1 + erf(edge / (sigma * Math.SQRT2)));
    clear *= 1 - layer.alpha * share;
  });
  return 1 - clear;
}
