/**
 * @module
 * The room a Mermaid diagram's editor takes (#1412, #1540): always the diagram's own bounds on
 * the board, so the selection outline the board draws around the block is the editor's edge on
 * all four sides. A diagram smaller than MIN_EDITOR lays its editor out at a size at least
 * MIN_EDITOR in both directions, in the diagram's proportions, and draws it scaled down into the
 * diagram's bounds; the view zooms in by the same scale, so the source reads at its own size on
 * screen. Kept apart from the editor so the view reads the type size without loading CodeMirror.
 */
import { side } from "@notorious/app/plugin";

/**
 * An editor at least this much wider than tall shows the source and its drawing side by side.
 */
const SIDE_BY_SIDE = 1.2;

/**
 * The least room the editor is laid out in, in board units: a diagram smaller than this has its
 * editor laid out at least this size and drawn scaled down into it, so the source and its drawing
 * each have room for a line of about forty characters.
 */
export const MIN_EDITOR = Object.freeze({ w: 640, h: 400 });

/**
 * The type size of the source as it is laid out, in the editor's own units.
 */
export const SOURCE_SIZE = 13;

/**
 * How the editor of a diagram is laid out: the size it is laid out at (`w`, `h`), the scale it is
 * drawn at so it fills the diagram's bounds exactly, and whether the source and the drawing sit
 * side by side.
 */
export interface EditorLayout {
  readonly w: number;
  readonly h: number;
  readonly scale: number;
  readonly sideBySide: boolean;
}

/**
 * The editor's layout for a diagram of `block`'s size. A diagram at least MIN_EDITOR in both
 * directions is laid out at its own size, at scale 1; a smaller one at its size divided by the
 * scale that brings its shorter side, against MIN_EDITOR, up to MIN_EDITOR. A size that is no
 * size (not finite, zero or less) takes MIN_EDITOR at scale 1, since it has no bounds to fill.
 */
export function editorLayout(
  block: { readonly w: number; readonly h: number },
): EditorLayout {
  const w = side(block.w), h = side(block.h);
  if (w === 0 || h === 0) return { ...MIN_EDITOR, scale: 1, sideBySide: true };
  const scale = Math.min(1, w / MIN_EDITOR.w, h / MIN_EDITOR.h);
  const laidW = w / scale, laidH = h / scale;
  return { w: laidW, h: laidH, scale, sideBySide: laidW >= laidH * SIDE_BY_SIDE };
}

/**
 * The source's type size on the board, in board units, for the view's zoom to read it: the size
 * it is laid out at, times the scale the editor is drawn at.
 */
export function sourceSizeOnBoard(block: { readonly w: number; readonly h: number }): number {
  return SOURCE_SIZE * editorLayout(block).scale;
}
