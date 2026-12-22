/**
 * @module
 * Where a block's border runs (#216): inside the block, so a border of any width never moves the
 * block's hit area or snapping. The canvas and the kit cards both place it from here, so they
 * draw one border alike at every zoom. Pure numbers and outlines, tested without drawing.
 */
import { outlineOf, type ShapeOutline } from "./shapeGeometry.ts";

/**
 * How far in from a block's edge its border's middle runs: half the border's width, so the border
 * lies inside the block's bounds; never past a quarter of the block's smaller side, so a border
 * wider than a small block fills it rather than turning inside out. 0 for no border, or a width or
 * side that is no finite number above zero.
 */
export function borderInset(width: number, w: number, h: number): number {
  if (!(width > 0) || !Number.isFinite(width)) return 0;
  const inset = Math.min(width / 2, w / 4, h / 4);
  return Number.isFinite(inset) && inset > 0 ? inset : 0;
}

/**
 * The outline a block's border runs along: its outline shrunk by the border's width, to be drawn
 * `inset` right and down, a shape's from its style, mirrored as it is flipped, and any other
 * kind's its rectangle.
 */
export function borderOutline(
  block: {
    readonly kind: string;
    readonly w: number;
    readonly style?: unknown;
    readonly flipX?: boolean;
    readonly flipY?: boolean;
  },
  height: number,
  width: number,
): { readonly outline: ShapeOutline; readonly inset: number } {
  const inset = borderInset(width, block.w, height);
  // A mirrored shape's border runs along its mirrored outline (ADR-0218).
  const outline = outlineOf({
    kind: block.kind,
    x: 0,
    y: 0,
    w: block.w - inset * 2,
    h: height - inset * 2,
    style: block.style,
    ...(block.flipX === true ? { flipX: true } : {}),
    ...(block.flipY === true ? { flipY: true } : {}),
  });
  return { outline, inset };
}
