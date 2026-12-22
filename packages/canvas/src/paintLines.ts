/**
 * @module
 * Draws a list of styled connector paths into one of the Pixi layers, a group of one look at a time:
 * the lines of a group in one stroke, its caps in one fill (solid caps), one fill and stroke
 * (hollow caps) or one stroke (stroked caps). The scene draws its connectors and the lines being
 * moved with it, so a line looks the same in each.
 */
import type { Graphics } from "pixi.js";
import { hasCapPart, traceCaps, traceLines } from "./connectorDrawing.ts";
import { lineGroups, type StyledPath } from "./lineLooks.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * Draws `paths` into `graphics`, a group of one look at a time: its lines in one stroke, its caps in
 * one fill; an empty list clears it. A hollow cap is filled with the theme's board color.
 */
export function paintLines(
  graphics: Graphics,
  paths: readonly StyledPath[],
  theme: SceneTheme,
): void {
  graphics.clear();
  if (paths.length === 0) return;
  const board = theme.canvas;
  for (const group of lineGroups(paths, theme)) {
    const color = Number.parseInt(group.color.slice(1), 16);
    const alpha = group.opacity;
    traceLines(graphics, group.paths);
    graphics.stroke({ width: group.width, color, alpha, cap: group.round ? "round" : "butt" });
    if (hasCapPart(group.paths, "solid")) {
      traceCaps(graphics, group.paths, "solid");
      graphics.fill({ color, alpha });
    }
    if (hasCapPart(group.paths, "hollow")) {
      traceCaps(graphics, group.paths, "hollow");
      graphics.fill({ color: board, alpha });
      graphics.stroke({ width: group.width, color, alpha });
    }
    if (hasCapPart(group.paths, "strokes")) {
      traceCaps(graphics, group.paths, "strokes");
      graphics.stroke({ width: group.width, color, alpha, cap: "butt" });
    }
  }
}
