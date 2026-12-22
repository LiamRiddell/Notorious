/**
 * @module
 * A drawing's outline as an SVG path (#167, ADR-0106), from the drawing's own `strokeOutline`, so
 * the card above 35% fills exactly the polygon the canvas fills below it, kept once for both.
 */
import type { SceneBlock } from "@notorious/canvas/plugin";
import { strokeOutline } from "./strokeDrawing.ts";

/**
 * The outline polygon as one closed SVG path, or nothing for a drawing with no points.
 */
export function strokeOutlinePath(block: SceneBlock): string {
  const outline = strokeOutline(block);
  if (outline.length < 6) return "";
  const parts: string[] = [];
  for (let index = 0; index + 1 < outline.length; index += 2) {
    const x = Math.round((outline[index] ?? 0) * 100) / 100;
    const y = Math.round((outline[index + 1] ?? 0) * 100) / 100;
    parts.push(`${index === 0 ? "M" : "L"}${x} ${y}`);
  }
  return `${parts.join(" ")} Z`;
}
