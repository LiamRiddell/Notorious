/**
 * @module
 * The path half of the SVG picture's drawing context (#1735, ADR-0513): a path built the way a 2D
 * canvas builds one, every point mapped through the transform in force when it is added, and
 * written as SVG path data in the picture's own pixels. Arcs and rounded corners become cubic
 * curves, so every shape is the same few commands whatever turn or flip drew it.
 */

/**
 * A 2D transform as a canvas holds it: the six numbers of `matrix(a b c d e f)`.
 */
export interface Transform {
  readonly scaleX: number;
  readonly shearY: number;
  readonly shearX: number;
  readonly scaleY: number;
  readonly shiftX: number;
  readonly shiftY: number;
}

/**
 * No transform: one picture pixel to a unit.
 */
export const IDENTITY: Transform = Object.freeze({
  scaleX: 1,
  shearY: 0,
  shearX: 0,
  scaleY: 1,
  shiftX: 0,
  shiftY: 0,
});

/**
 * The transform that does `first` and then `second` (a canvas's `translate`, `rotate` and `scale`
 * each put their own in front of what is already set).
 */
export function compose(second: Transform, first: Transform): Transform {
  return {
    scaleX: second.scaleX * first.scaleX + second.shearX * first.shearY,
    shearY: second.shearY * first.scaleX + second.scaleY * first.shearY,
    shearX: second.scaleX * first.shearX + second.shearX * first.scaleY,
    scaleY: second.shearY * first.shearX + second.scaleY * first.scaleY,
    shiftX: second.scaleX * first.shiftX + second.shearX * first.shiftY + second.shiftX,
    shiftY: second.shearY * first.shiftX + second.scaleY * first.shiftY + second.shiftY,
  };
}

/**
 * How far the transform stretches a line's width: the square root of its determinant's size.
 */
export function stretchOf(transform: Transform): number {
  return Math.sqrt(
    Math.abs(transform.scaleX * transform.scaleY - transform.shearY * transform.shearX),
  );
}

/**
 * A number as it is written in a picture: finite, rounded to three places, no trailing zeros.
 */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * Whether a value is a list a canvas reads corner radii from.
 */
function isIterable(value: unknown): value is Iterable<unknown> {
  return typeof value === "object" && value !== null && Symbol.iterator in value;
}

/**
 * The four corner radii of a rounded rectangle, top left first, as a canvas reads them: one
 * number for all four, or a list of one to four (the browser's own rule for two and three).
 */
export function cornerRadii(radii: unknown): readonly [number, number, number, number] {
  const read = (value: unknown): number => {
    if (typeof value === "number") return Number.isFinite(value) ? Math.max(0, value) : 0;
    if (typeof value === "object" && value !== null && "x" in value) return read(value.x);
    return 0;
  };
  const list: number[] = isIterable(radii) ? Array.from(radii, read) : [read(radii)];
  const [first = 0, second = first, third = first, fourth = second] = list;
  if (list.length === 2) return [first, second, first, second];
  if (list.length === 3) return [first, second, third, second];
  return [first, second, third, fourth];
}

/**
 * A path under construction, in the picture's pixels.
 */
export class SvgPath {
  readonly #parts: string[] = [];
  #current: { x: number; y: number } | null = null;
  #start: { x: number; y: number } | null = null;

  /**
   * Whether anything was added since the path began.
   */
  get empty(): boolean {
    return this.#parts.length === 0;
  }

  /**
   * The path data so far.
   */
  get data(): string {
    return this.#parts.join("");
  }

  /**
   * Forgets everything: the next call starts a new path.
   */
  clear(): void {
    this.#parts.length = 0;
    this.#current = null;
    this.#start = null;
  }

  /**
   * Starts a sub path at the point, mapped through `at`.
   */
  moveTo(at: Transform, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const point = apply(at, x, y);
    this.#parts.push(`M${formatNumber(point.x)} ${formatNumber(point.y)}`);
    this.#current = point;
    this.#start = point;
  }

  /**
   * Adds a straight line to the point; with no sub path yet it starts one there.
   */
  lineTo(at: Transform, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (this.#current === null) return this.moveTo(at, x, y);
    const point = apply(at, x, y);
    this.#parts.push(`L${formatNumber(point.x)} ${formatNumber(point.y)}`);
    this.#current = point;
  }

  /**
   * Adds a quadratic curve through one control point.
   */
  quadraticTo(at: Transform, cx: number, cy: number, x: number, y: number): void {
    if (![cx, cy, x, y].every(Number.isFinite)) return;
    if (this.#current === null) this.moveTo(at, cx, cy);
    const control = apply(at, cx, cy);
    const point = apply(at, x, y);
    this.#parts.push(
      `Q${formatNumber(control.x)} ${formatNumber(control.y)} ${formatNumber(point.x)} ${
        formatNumber(point.y)
      }`,
    );
    this.#current = point;
  }

  /**
   * Adds a cubic curve through two control points.
   */
  cubicTo(
    at: Transform,
    controls: readonly [number, number, number, number],
    x: number,
    y: number,
  ): void {
    if (![...controls, x, y].every(Number.isFinite)) return;
    if (this.#current === null) this.moveTo(at, controls[0], controls[1]);
    const first = apply(at, controls[0], controls[1]);
    const second = apply(at, controls[2], controls[3]);
    const point = apply(at, x, y);
    this.#parts.push(
      `C${formatNumber(first.x)} ${formatNumber(first.y)} ${formatNumber(second.x)} ${
        formatNumber(second.y)
      } ` +
        `${formatNumber(point.x)} ${formatNumber(point.y)}`,
    );
    this.#current = point;
  }

  /**
   * Closes the sub path back to where it started.
   */
  close(): void {
    if (this.#start === null) return;
    this.#parts.push("Z");
    this.#current = this.#start;
  }

  /**
   * Adds a rectangle as its own closed sub path.
   */
  rect(at: Transform, x: number, y: number, w: number, h: number): void {
    this.moveTo(at, x, y);
    this.lineTo(at, x + w, y);
    this.lineTo(at, x + w, y + h);
    this.lineTo(at, x, y + h);
    this.close();
  }

  /**
   * Adds a rectangle with rounded corners as its own closed sub path, each corner at most half a
   * side, and all four scaled down together when two beside each other would overlap.
   */
  roundRect(at: Transform, box: readonly [number, number, number, number], radii: unknown): void {
    const [left, top, width, height] = box;
    if (![left, top, width, height].every(Number.isFinite)) return;
    const x = width < 0 ? left + width : left;
    const y = height < 0 ? top + height : top;
    const w = Math.abs(width);
    const h = Math.abs(height);
    const [tl, tr, br, bl] = fitted(cornerRadii(radii), w, h);
    // Each side, then the corner that turns into the next; a square corner adds no curve.
    const corner = (radius: number, cx: number, cy: number, from: number) => {
      if (radius > 0) {
        this.arc(
          at,
          { x: cx, y: cy, rx: radius, ry: radius, turn: 0 },
          from,
          from + Math.PI / 2,
          false,
        );
      }
    };
    this.moveTo(at, x + tl, y);
    this.lineTo(at, x + w - tr, y);
    corner(tr, x + w - tr, y + tr, -Math.PI / 2);
    this.lineTo(at, x + w, y + h - br);
    corner(br, x + w - br, y + h - br, 0);
    this.lineTo(at, x + bl, y + h);
    corner(bl, x + bl, y + h - bl, Math.PI / 2);
    this.lineTo(at, x, y + tl);
    corner(tl, x + tl, y + tl, Math.PI);
    this.close();
  }

  /**
   * Adds an arc of an ellipse as a canvas does: a line from where the path is to the arc's start
   * (or a new sub path there), then the arc, as cubic curves of at most a quarter turn each.
   */
  arc(
    at: Transform,
    ellipse: { x: number; y: number; rx: number; ry: number; turn: number },
    from: number,
    to: number,
    backwards: boolean,
  ): void {
    const { x, y, rx, ry, turn } = ellipse;
    if (![x, y, rx, ry, turn, from, to].every(Number.isFinite) || rx < 0 || ry < 0) return;
    const at0 = onEllipse(ellipse, from);
    if (this.#current === null) this.moveTo(at, at0.x, at0.y);
    else this.lineTo(at, at0.x, at0.y);
    const sweep = sweepOf(from, to, backwards);
    const steps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
    const step = sweep / steps;
    // One cubic per step: a quarter turn's handle is 4/3 tan(a quarter of the turn) long.
    const handle = 4 / 3 * Math.tan(step / 4);
    for (let index = 0; index < steps; index++) {
      const begin = from + step * index;
      const end = begin + step;
      const one = onEllipse(ellipse, begin);
      const two = onEllipse(ellipse, end);
      const slopeOne = slopeOn(ellipse, begin);
      const slopeTwo = slopeOn(ellipse, end);
      this.cubicTo(
        at,
        [
          one.x + slopeOne.x * handle,
          one.y + slopeOne.y * handle,
          two.x - slopeTwo.x * handle,
          two.y - slopeTwo.y * handle,
        ],
        two.x,
        two.y,
      );
    }
  }
}

/**
 * A point mapped through a transform.
 */
export function apply(at: Transform, x: number, y: number): { x: number; y: number } {
  return {
    x: at.scaleX * x + at.shearX * y + at.shiftX,
    y: at.shearY * x + at.scaleY * y + at.shiftY,
  };
}

/**
 * The point of an ellipse at an angle, turned about its center.
 */
function onEllipse(
  ellipse: { x: number; y: number; rx: number; ry: number; turn: number },
  angle: number,
): { x: number; y: number } {
  const px = ellipse.rx * Math.cos(angle);
  const py = ellipse.ry * Math.sin(angle);
  const sin = Math.sin(ellipse.turn);
  const cos = Math.cos(ellipse.turn);
  return { x: ellipse.x + px * cos - py * sin, y: ellipse.y + px * sin + py * cos };
}

/**
 * The direction an ellipse's point moves in at an angle, per radian, turned about its center.
 */
function slopeOn(
  ellipse: { rx: number; ry: number; turn: number },
  angle: number,
): { x: number; y: number } {
  const px = -ellipse.rx * Math.sin(angle);
  const py = ellipse.ry * Math.cos(angle);
  const sin = Math.sin(ellipse.turn);
  const cos = Math.cos(ellipse.turn);
  return { x: px * cos - py * sin, y: px * sin + py * cos };
}

/**
 * How far an arc turns, signed, as a canvas works it out: a full circle when the angles are a
 * whole turn or more apart in the direction drawn, else the turn from `from` to `to` that way.
 */
export function sweepOf(from: number, to: number, backwards: boolean): number {
  const full = Math.PI * 2;
  if (!backwards && to - from >= full) return full;
  if (backwards && from - to >= full) return -full;
  const raw = ((to - from) % full + full) % full;
  if (!backwards) return raw;
  return raw === 0 ? 0 : raw - full;
}

/**
 * The corner radii scaled down together so no two corners on a side are longer than the side.
 */
function fitted(
  radii: readonly [number, number, number, number],
  width: number,
  height: number,
): readonly [number, number, number, number] {
  const [tl, tr, br, bl] = radii;
  const ratios = [
    tl + tr > 0 ? width / (tl + tr) : 1,
    bl + br > 0 ? width / (bl + br) : 1,
    tl + bl > 0 ? height / (tl + bl) : 1,
    tr + br > 0 ? height / (tr + br) : 1,
  ];
  const shrink = Math.min(1, ...ratios);
  return [tl * shrink, tr * shrink, br * shrink, bl * shrink];
}
