/**
 * @module
 * The SVG path of the outlines that are true curves (#1825): an ellipse is two arc commands and a
 * rounded rectangle four lines and four arcs, so a card draws them smooth at any zoom, where the
 * polygon the canvas hits and draws below the kit's zoom is cut finer as the shape grows
 * (`circleSegments`). Every other outline stays the polygon's path. Pure, and the numbers are
 * written as `pathData` writes them.
 */

/**
 * A number with at most two decimals, as SVG path data writes it.
 */
function short(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * The path of an ellipse filling a box `w` by `h`: from its left point round the bottom to its right
 * point and back, as two arcs. Empty for a size that is no number above 0.
 */
export function ellipsePath(w: number, h: number): string {
  if (!(w > 0) || !(h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) return "";
  const rx = short(w / 2);
  const ry = short(h / 2);
  const middle = short(h / 2);
  return `M0 ${middle} A${rx} ${ry} 0 1 0 ${short(w)} ${middle} A${rx} ${ry} 0 1 0 0 ${middle} Z`;
}

/**
 * The path of a rectangle `w` by `h` with corners of `radius`, held to half the shorter side: four
 * straight lines joined by four quarter arcs, clockwise from the top left corner's end. Empty for a
 * size that is no number above 0; a radius of 0 or less is the plain rectangle.
 */
export function roundedRectanglePath(w: number, h: number, radius: number): string {
  if (!(w > 0) || !(h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) return "";
  const corner = Number.isFinite(radius) ? Math.max(0, Math.min(radius, w / 2, h / 2)) : 0;
  if (!(corner > 0)) return `M0 0 L${short(w)} 0 L${short(w)} ${short(h)} L0 ${short(h)} Z`;
  const radiusText = short(corner);
  const right = short(w - corner);
  const bottom = short(h - corner);
  return `M${radiusText} 0 L${right} 0 A${radiusText} ${radiusText} 0 0 1 ${
    short(w)
  } ${radiusText} L${short(w)} ${bottom} ` +
    `A${radiusText} ${radiusText} 0 0 1 ${right} ${short(h)} L${radiusText} ${
      short(h)
    } A${radiusText} ${radiusText} 0 0 1 0 ${bottom} ` +
    `L0 ${radiusText} A${radiusText} ${radiusText} 0 0 1 ${radiusText} 0 Z`;
}
