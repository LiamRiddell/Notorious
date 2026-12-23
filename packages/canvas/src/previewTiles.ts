/**
 * @module
 * How a board link's preview is painted on a 2D canvas (ADR-0072): the linked board's tiles in the
 * 160 by 100 preview frame, on the canvas's own color, each in its tone's fill and edge, the
 * card's. The scene paints a preview once into a texture every card showing that board shares
 * (`previewTextures.ts`), and an image, a PDF or a copied picture of blocks paints the same frame
 * into a card's place (`linkExportPictures.ts`, #1881), so the board and its exports agree. It
 * imports nothing that draws on the GPU.
 */
import { colorToHex, hexToColor } from "@notorious/common";
import { isHexColor } from "@notorious/model/blocks";
import { type LinkPreview, PREVIEW_FRAME, PREVIEW_TONES, type PreviewRect } from "./linkLook.ts";
import { FALLBACK_STICKY_PAPER } from "./sceneThemeFallback.ts";
import { linkTokensOf } from "./linkTokens.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * The calls of a 2D context a preview's tiles are painted with.
 */
export interface TilesContext {
  fillStyle: unknown;
  strokeStyle: unknown;
  globalAlpha: number;
  lineWidth: number;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  stroke(): void;
}

/**
 * The width of a tile's edge in the preview frame's units. The card paints its own preview with the
 * same number, so a tile's edge is the same on both sides of the 35% swap.
 */
export const TILE_EDGE_WIDTH = 0.5;

/**
 * The fill and edge a tile is painted in: the kit's tone tokens, which the card's own preview
 * paints with.
 */
export function toneColor(tone: string, theme: SceneTheme): { fill: number; edge: number } {
  // A tone that is not one of the three reads as the plain one.
  const known = PREVIEW_TONES.find((name) => name === tone);
  return linkTokensOf(theme).tones[known ?? "neutral"];
}

/**
 * The fill and edge a tile is painted in: its own color when it has one the theme can draw (a
 * sticky color in the theme's paper, a custom color as stored), edged in the same color as paper
 * has no edge, and its tone's otherwise, so an older summary and a name this build does not know
 * still draw (#4118). The card's own preview paints the same colors from the same tokens.
 */
export function tileColor(
  tile: Pick<PreviewRect, "tone" | "color">,
  theme: SceneTheme,
): { fill: number; edge: number } {
  const own = tile.color;
  if (own === undefined) return toneColor(tile.tone, theme);
  // The papers are a Map, so a name such as `__proto__` finds nothing and the tile keeps its tone.
  const paper = isHexColor(own)
    ? hexToColor(own)
    : (theme.stickyPaper ?? FALLBACK_STICKY_PAPER).colors.get(own)?.fill;
  return paper === undefined ? toneColor(tile.tone, theme) : { fill: paper, edge: paper };
}

/**
 * Paints a preview's tiles in the frame's units from the origin, on the canvas's own color, each
 * with a hairline in the frame's border color, every pass at `alpha` times its own opacity (a
 * card whose board was deleted paints its preview grayed).
 */
export function paintPreviewTiles(
  context: TilesContext,
  preview: LinkPreview,
  theme: SceneTheme,
  alpha = 1,
): void {
  const opacity = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 0;
  context.globalAlpha = opacity;
  context.fillStyle = colorToHex(theme.canvas);
  context.fillRect(0, 0, PREVIEW_FRAME.width, PREVIEW_FRAME.height);
  context.lineWidth = TILE_EDGE_WIDTH;
  for (const tile of preview.tiles) {
    const tone = tileColor(tile, theme);
    context.fillStyle = colorToHex(tone.fill);
    context.fillRect(tile.x, tile.y, tile.w, tile.h);
    context.strokeStyle = colorToHex(tone.edge);
    context.beginPath();
    context.rect(tile.x, tile.y, tile.w, tile.h);
    context.stroke();
  }
}
