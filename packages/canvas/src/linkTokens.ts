/**
 * @module
 * The lengths, colors and sizes the link card and the board link draw with on the canvas (0.31.0
 * S1), read from the kit's tokens like the rest of the scene's theme, so the kinds' drawing code
 * holds no literal length, color or opacity of its own: the corners (`radius-md`, `radius-xs`,
 * `card-radius-board`), the space the close card's text is laid out by (`space-unit`, `space-2`),
 * the type sizes of the middle drawing (`link-title-size`, `link-name-size`, `link-label-size`),
 * the video still's colors (`embed-*`) and the opacity of a deleted board's preview
 * (`opacity-dimmed`). The fallback is the light value of each token, which a test compares with
 * `packages/ui/tokens/tokens.css`.
 */
import type { PreviewTone } from "./linkLook.ts";
import {
  cssColorToNumber,
  cssPixels,
  cssTranslucent,
  type SceneTheme,
  unitOf,
} from "./sceneTheme.ts";

/**
 * A color with its own opacity, as a token writes it.
 */
export interface LinkColor {
  readonly color: number;
  readonly alpha: number;
}

/**
 * A preview tile's fill and its edge, as the kit's tone tokens write them.
 */
export interface PreviewToneColors {
  readonly fill: number;
  readonly edge: number;
}

/**
 * What the link kinds read of the theme.
 */
export interface LinkTokens {
  /**
   * The dark a video's still is drawn in, and the play triangle's color: `embed-ground`.
   */
  readonly embedGround: number;
  /**
   * The play disc: `embed-play`.
   */
  readonly embedPlay: LinkColor;
  /**
   * The ink on a video's still: `embed-foreground`.
   */
  readonly embedForeground: number;
  /**
   * The corners of a plain card and a board link, and their selection line: `radius-md`.
   */
  readonly radiusMd: number;
  /**
   * The corners of a picture inset in a card: `radius-xs`.
   */
  readonly radiusXs: number;
  /**
   * The corners of a video's still: `card-radius-board`.
   */
  readonly cardRadius: number;
  /**
   * The base step of the space scale: `space-unit`.
   */
  readonly spaceUnit: number;
  /**
   * A plain card's title size at the middle level: `link-title-size`.
   */
  readonly titleSize: number;
  /**
   * A video's name over its still at the middle level: `link-name-size`.
   */
  readonly nameSize: number;
  /**
   * A card's name when the kit's card look draws it: `link-label-size`.
   */
  readonly labelSize: number;
  /**
   * How opaque a deleted board's preview is drawn: `opacity-dimmed`.
   */
  readonly dimmed: number;
  /**
   * How opaque text that is a hint, or a name that is only the site, is drawn:
   * `opacity-secondary`.
   */
  readonly secondary: number;
  /**
   * The fill and edge of a preview's tile in each tone, the kit's `tone-<tone>-bg` and
   * `tone-<tone>-border`, which the card's own preview paints with, so the 35% swap changes no tile.
   */
  readonly tones: Readonly<Record<PreviewTone, PreviewToneColors>>;
  /**
   * The width of a card's edge: `stroke-hairline`.
   */
  readonly hairline: number;
}

/**
 * The light value of each token, used when a token cannot be read.
 */
export const FALLBACK_LINK_TOKENS: LinkTokens = Object.freeze({
  embedGround: 0x1b1b1f,
  embedPlay: Object.freeze({ color: 0xffffff, alpha: 0.92 }),
  embedForeground: 0xffffff,
  radiusMd: 8,
  radiusXs: 4,
  cardRadius: 14,
  spaceUnit: 4,
  titleSize: 18,
  nameSize: 15,
  labelSize: 14,
  dimmed: 0.5,
  secondary: 0.7,
  tones: Object.freeze({
    neutral: Object.freeze({ fill: 0xf1f0ee, edge: 0xdddbd7 }),
    amber: Object.freeze({ fill: 0xfef5d6, edge: 0xf6dd8e }),
    blue: Object.freeze({ fill: 0xe6f0fd, edge: 0xa9c8f5 }),
  }),
  hairline: 1,
});

/**
 * A tone's fill and edge from the page's tokens, each falling back to its light value.
 */
function toneColors(
  read: (token: string) => string,
  tone: PreviewTone,
  fallback: PreviewToneColors,
): PreviewToneColors {
  return Object.freeze({
    fill: cssColorToNumber(read(`--tone-${tone}-bg`)) ?? fallback.fill,
    edge: cssColorToNumber(read(`--tone-${tone}-border`)) ?? fallback.edge,
  });
}

/**
 * The link kinds' tokens from the page's, each falling back to its light value.
 */
export function readLinkTokens(read: (token: string) => string): LinkTokens {
  const fallback = FALLBACK_LINK_TOKENS;
  return Object.freeze({
    embedGround: cssColorToNumber(read("--embed-ground")) ?? fallback.embedGround,
    embedPlay: cssTranslucent(read("--embed-play")) ?? fallback.embedPlay,
    embedForeground: cssColorToNumber(read("--embed-foreground")) ?? fallback.embedForeground,
    radiusMd: cssPixels(read("--radius-md"), fallback.radiusMd),
    radiusXs: cssPixels(read("--radius-xs"), fallback.radiusXs),
    cardRadius: cssPixels(read("--card-radius-board"), fallback.cardRadius),
    spaceUnit: cssPixels(read("--space-unit"), fallback.spaceUnit),
    titleSize: cssPixels(read("--link-title-size"), fallback.titleSize),
    nameSize: cssPixels(read("--link-name-size"), fallback.nameSize),
    labelSize: cssPixels(read("--link-label-size"), fallback.labelSize),
    dimmed: unitOf(read("--opacity-dimmed"), fallback.dimmed),
    secondary: unitOf(read("--opacity-secondary"), fallback.secondary),
    tones: Object.freeze({
      neutral: toneColors(read, "neutral", fallback.tones.neutral),
      amber: toneColors(read, "amber", fallback.tones.amber),
      blue: toneColors(read, "blue", fallback.tones.blue),
    }),
    hairline: cssPixels(read("--stroke-hairline"), fallback.hairline),
  });
}

/**
 * The link tokens of `theme`: the ones it read, or the light values for a theme made without them.
 */
export function linkTokensOf(theme: Pick<SceneTheme, "link">): LinkTokens {
  return theme.link ?? FALLBACK_LINK_TOKENS;
}

/**
 * How far in a plain card's text starts, in board units: the close card's `space-unit` times 7.
 */
export function plainTextInset(tokens: LinkTokens): number {
  return tokens.spaceUnit * 7;
}

/**
 * The space between a plain card's site row and the edge of its picture, in board units: `space-2`.
 */
export function linkGap(tokens: LinkTokens): number {
  return tokens.spaceUnit * 2;
}

/**
 * The height of a plain card's site row, in board units: `space-6`.
 */
export function siteRowHeight(tokens: LinkTokens): number {
  return tokens.spaceUnit * 6;
}
