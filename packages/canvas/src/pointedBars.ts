/**
 * @module
 * A pointed block's skeleton on the canvas (#1670, ADR-0434 §17): at the middle and far levels of
 * detail a block whose content lives in its own document draws no content, so its body draws the
 * skeleton's bars in its stored box, the same bars and spacing the kit's `Skeleton` draws close up
 * (`@notorious/ui/skeleton`), in the `skeleton` token. The block's header band (its title) is
 * left clear, and far out only the bars that stay a pixel or more on screen are drawn.
 */
import { SKELETON_ROW, skeletonBars } from "@notorious/ui/skeleton";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { SceneTheme } from "./sceneTheme.ts";
import type { BlockDrawing, ShapePen } from "./blocks/drawing.ts";

/**
 * The band at the top of a pointed block left clear for its title, in board units, at most a
 * quarter of the block.
 */
export const POINTED_HEADER = 44;

/**
 * The most rows a pointed block's skeleton draws on the canvas.
 */
export const MOST_POINTED_ROWS = 40;

/**
 * Whether `block` draws its skeleton: it points at a content document and is not collapsed.
 */
export function drawsSkeleton(block: SceneBlock): boolean {
  return block.content !== undefined && !block.collapsed;
}

/**
 * Draws `block`'s skeleton bars into `card`, `height` high, in `theme`'s skeleton color; answers
 * how many bars it drew.
 */
export function drawPointedBars(
  card: ShapePen,
  block: SceneBlock,
  height: number,
  theme: SceneTheme,
): number {
  if (!drawsSkeleton(block)) return 0;
  const header = Math.min(POINTED_HEADER, Math.max(0, height) / 4);
  const body = Math.max(0, height - header);
  const rows = Math.min(MOST_POINTED_ROWS, Math.floor(body / SKELETON_ROW));
  const bars = skeletonBars({ shape: "rows", width: block.w, height: body, count: rows });
  for (const bar of bars) card.rect(bar.x, header + bar.y, bar.width, bar.height);
  if (bars.length > 0) card.fill({ color: theme.skeleton ?? theme.border });
  return bars.length;
}

/**
 * Draws `block`'s shape with `drawing`, then its skeleton bars when it points at a content
 * document, so every kind's middle and far forms show the skeleton without drawing it itself.
 */
export function drawShapeWithSkeleton(
  drawing: BlockDrawing,
  card: ShapePen,
  block: SceneBlock,
  height: number,
  theme: SceneTheme,
  far: boolean,
): void {
  drawing.drawShape(card, block, height, theme, far);
  drawPointedBars(card, block, height, theme);
}

/**
 * Draws a map's skeleton into `card`, `width` by `height`: `count` rounded pills in rows, the same
 * the kit's `Skeleton` draws for `shape="nodes"` close up, in `theme`'s skeleton color. For a kind
 * whose content is drawn by the page (a diagram), so far out and at the middle level its loading
 * card shows the one skeleton. Answers how many pills it drew; none for a box too small for one,
 * or a size or count that is no finite number.
 */
export function drawNodeBars(
  card: ShapePen,
  width: number,
  height: number,
  theme: SceneTheme,
  count: number,
): number {
  const bars = skeletonBars({ shape: "nodes", width, height, count });
  for (const bar of bars) {
    if (bar.round) card.roundRect(bar.x, bar.y, bar.width, bar.height, bar.height / 2);
    else card.rect(bar.x, bar.y, bar.width, bar.height);
  }
  if (bars.length > 0) card.fill({ color: theme.skeleton ?? theme.border });
  return bars.length;
}
