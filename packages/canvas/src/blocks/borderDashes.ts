/**
 * @module
 * A dashed or dotted border as segments (#213): a dash 4 times the border's width with a gap of
 * twice it, a round dot as wide as the border with a gap of twice it, laid along a rounded
 * rectangle's edge. Working them out walks the whole edge, so each is kept per size and style:
 * a block drawn again at the same size draws from the kept segments, and many blocks of one
 * size share them. Pure numbers, so they are tested without drawing.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["w, h, radius, width, style"] --> KEPT{"Kept?"}
 *   KEPT -->|yes| SEGMENTS["Segments"]
 *   KEPT -->|no| WALK["Walk the rounded edge,<br/>a dash or a dot each period"] --> SEGMENTS
 * ```
 */

/**
 * How many straight pieces each rounded corner is walked as.
 */
const CORNER_STEPS = 8;

/**
 * The most dashes or dots one border is drawn with: past it, the pattern stretches, so a block a
 * million units wide never costs a million dashes.
 */
export const MAX_BORDER_MARKS = 2_000;

/**
 * How many borders' segments are kept.
 */
export const KEPT_BORDERS = 256;

/**
 * The segments of a dashed border, as `x1, y1, x2, y2` four numbers each, or the centers of a
 * dotted one's dots, as `x, y` two numbers each.
 */
export interface BorderMarks {
  readonly style: "dashed" | "dotted";
  readonly values: readonly number[];
  /**
   * A dot's radius, for a dotted border.
   */
  readonly dotRadius: number;
}

/**
 * The borders worked out so far, oldest first.
 */
const KEPT = new Map<string, BorderMarks>();

/**
 * The points along a rounded rectangle's edge, clockwise from the top left corner's end.
 */
function edgePoints(w: number, h: number, radius: number): number[] {
  const corner = Math.max(0, Math.min(radius, w / 2, h / 2));
  const points: number[] = [];
  // Each corner's center and the angle its quarter starts at, clockwise from the top right.
  const corners: readonly (readonly [number, number, number])[] = [
    [w - corner, corner, -Math.PI / 2],
    [w - corner, h - corner, 0],
    [corner, h - corner, Math.PI / 2],
    [corner, corner, Math.PI],
  ];
  points.push(corner, 0);
  for (const [x, y, start] of corners) {
    for (let step = 0; step <= CORNER_STEPS; step++) {
      const angle = start + (step / CORNER_STEPS) * (Math.PI / 2);
      points.push(x + corner * Math.cos(angle), y + corner * Math.sin(angle));
    }
  }
  points.push(corner, 0);
  return points;
}

/**
 * Walks the edge `points` and calls `mark` with each stretch the pattern draws: from `at` along
 * the edge for `length`, every `period`.
 */
function walk(
  points: readonly number[],
  period: number,
  length: number,
  mark: (x1: number, y1: number, x2: number, y2: number) => void,
): void {
  let phase = 0;
  for (let index = 0; index + 3 < points.length; index += 2) {
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = points.slice(index, index + 4);
    const piece = Math.hypot(x2 - x1, y2 - y1);
    // Within one straight piece, each stretch the pattern draws is cut to the piece.
    for (let along = -phase; along < piece; along += period) {
      const from = Math.max(0, along);
      const to = Math.min(piece, along + length);
      if (to > from && piece > 0) {
        const dx = (x2 - x1) / piece, dy = (y2 - y1) / piece;
        mark(x1 + dx * from, y1 + dy * from, x1 + dx * to, y1 + dy * to);
      }
    }
    phase = (phase + piece) % period;
  }
}

/**
 * The perimeter of a rounded rectangle.
 */
function perimeter(w: number, h: number, radius: number): number {
  const corner = Math.max(0, Math.min(radius, w / 2, h / 2));
  return 2 * (w + h) - 8 * corner + 2 * Math.PI * corner;
}

/**
 * The marks of a dashed or dotted line along `points` (`x, y` two numbers each), `distance` long
 * in all: a dash 4 times `width` or a dot as wide, each with a gap of twice `width`, the pattern
 * stretched past MAX_BORDER_MARKS marks.
 */
export function marksAlong(
  points: readonly number[],
  distance: number,
  width: number,
  style: "dashed" | "dotted",
): BorderMarks {
  const length = style === "dashed" ? 4 * width : width;
  const basePeriod = length + 2 * width;
  // A line so long it would need more marks than MAX_BORDER_MARKS stretches its pattern.
  const period = Math.max(basePeriod, distance / MAX_BORDER_MARKS);
  const scale = period / basePeriod;
  const values: number[] = [];
  walk(points, period, length * scale, (x1, y1, x2, y2) => {
    if (style === "dashed") values.push(x1, y1, x2, y2);
    else values.push((x1 + x2) / 2, (y1 + y2) / 2);
  });
  return Object.freeze({ style, values: Object.freeze(values), dotRadius: width / 2 });
}

/**
 * Works out a border's marks without keeping them.
 */
function marksOf(
  w: number,
  h: number,
  radius: number,
  width: number,
  style: "dashed" | "dotted",
): BorderMarks {
  return marksAlong(edgePoints(w, h, radius), perimeter(w, h, radius), width, style);
}

/**
 * A dashed or dotted border's marks for a block `w` by `h` with rounded corners, kept per size
 * and style. Empty for a size or width that is not one.
 */
export function borderMarks(
  w: number,
  h: number,
  radius: number,
  width: number,
  style: "dashed" | "dotted",
): BorderMarks {
  const usable = [w, h, width].every((value) => Number.isFinite(value) && value > 0) &&
    Number.isFinite(radius);
  if (!usable) return Object.freeze({ style, values: Object.freeze([]), dotRadius: 0 });
  const key = `${style}:${w}:${h}:${radius}:${width}`;
  const kept = KEPT.get(key);
  if (kept !== undefined) return kept;
  const made = marksOf(w, h, radius, width, style);
  KEPT.set(key, made);
  // The oldest border is forgotten first once KEPT_BORDERS are kept.
  if (KEPT.size > KEPT_BORDERS) {
    const oldest = KEPT.keys().next();
    if (oldest.done !== true) KEPT.delete(oldest.value);
  }
  return made;
}
