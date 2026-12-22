/**
 * @module
 * Where an image placeholder's parts sit in its box (#1838, #3030), in board units from the box's
 * top left corner: the `image` glyph over the words, both centered, as the kit's card lays them out
 * (`imageCard.tsx`: a flex column centered in the card's box inside its 1 unit edge, a gap of
 * `space-2` between the glyph (`icon-lg`) and a line of `text-caption`, padded by
 * `card-padding-board` but never more than a quarter of the width). The canvas draws the middle
 * level from these numbers and the card reads the same ones, so crossing 35% moves nothing.
 *
 * ```mermaid
 * flowchart TB
 *   BOX["Box w by h, 1 unit edge"] --> PARTS{"Width"}
 *   PARTS -->|"under 48"| NONE["Nothing"]
 *   PARTS -->|"48 to 95"| ICON["Glyph only"]
 *   PARTS -->|"96 and over"| BOTH["Glyph over words"]
 *   ICON --> CENTER["Centered in the box"]
 *   BOTH --> CENTER
 * ```
 */

/**
 * The width of the card's edge, `1px solid var(--border)`.
 */
export const PLACEHOLDER_EDGE = 1;

/**
 * The glyph's box: `icon-lg`.
 */
export const PLACEHOLDER_ICON_SIZE = 20;

/**
 * The gap between the glyph and the words: `space-2`.
 */
export const PLACEHOLDER_GAP = 8;

/**
 * The words' line: `text-caption`'s line height.
 */
export const PLACEHOLDER_LINE_HEIGHT = 20;

/**
 * The words' type size: `text-caption`.
 */
export const PLACEHOLDER_LINE_SIZE = 13;

/**
 * The most the content is padded by: `card-padding-board`.
 */
export const PLACEHOLDER_PADDING_CAP = 16;

/**
 * The narrowest card, in board units, that draws the glyph: the glyph with its padding and the edge.
 */
export const PLACEHOLDER_ICON_MIN_WIDTH = 48;

/**
 * The narrowest card, in board units, that draws the words, which are clipped to the card: below
 * this a letter or two would show, as the "W" of "Waiting" at the foot of a sliver.
 */
export const PLACEHOLDER_LINE_MIN_WIDTH = 96;

/**
 * What a placeholder `width` wide draws: only what fits (#1826). A width that is not a finite
 * number draws nothing.
 */
export function placeholderParts(
  width: number,
): { readonly icon: boolean; readonly line: boolean } {
  const wide = Number.isFinite(width) ? width : 0;
  return { icon: wide >= PLACEHOLDER_ICON_MIN_WIDTH, line: wide >= PLACEHOLDER_LINE_MIN_WIDTH };
}

/**
 * Where the parts of a placeholder `width` by `height` go: the glyph's top left corner, the top of
 * the words' line and its middle across, and the room the words have between the padding. A part
 * the width does not draw is null. A size that is not a positive finite number places nothing.
 */
export function placeholderLayout(width: number, height: number): {
  readonly padding: number;
  readonly room: number;
  readonly icon: { readonly x: number; readonly y: number } | null;
  readonly line: { readonly middle: number; readonly top: number } | null;
} {
  const none = { padding: 0, room: 0, icon: null, line: null };
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return none;
  }
  const parts = placeholderParts(width);
  const inner = width - PLACEHOLDER_EDGE * 2;
  // The card pads by a share of its own width, so a narrow card keeps the width of its block.
  const padding = Math.min(PLACEHOLDER_PADDING_CAP, inner * 0.25);
  const icon = parts.icon ? PLACEHOLDER_ICON_SIZE : 0;
  const gap = parts.icon && parts.line ? PLACEHOLDER_GAP : 0;
  const line = parts.line ? PLACEHOLDER_LINE_HEIGHT : 0;
  // Centered in the box inside the edge; a box too short for them centers and clips them.
  const top = PLACEHOLDER_EDGE + (height - PLACEHOLDER_EDGE * 2 - (icon + gap + line)) / 2;
  return {
    padding,
    room: inner - padding * 2,
    icon: parts.icon ? { x: (width - PLACEHOLDER_ICON_SIZE) / 2, y: top } : null,
    line: parts.line ? { middle: width / 2, top: top + icon + gap } : null,
  };
}
