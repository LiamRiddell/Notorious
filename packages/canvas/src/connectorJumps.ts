/**
 * @module
 * Line jumps (#165, ADR-0224): where a connector with `jumps` on crosses a connector drawn below
 * it, its line hops over the crossing in a small semicircle, so a crossing reads as two lines
 * passing and never as a junction. A straight or elbowed line takes the arcs; a curved, dashed or
 * dotted line draws plain crossings. The arc has a radius of 1.5 times the line's width plus 3
 * board units, and it bulges to the same side whichever way the line runs, so reversing a
 * connector never flips an arc.
 *
 * The arcs are points in the path's `line`, so every layer that draws a path (the Pixi tiles, the
 * canvas over the cards, the buried strokes) draws them with no change. `ConnectorJumps` keeps the
 * path each jumping connector would have without arcs, and works out arcs again only for the
 * connectors that jump and meet a connector whose path changed (or that was on screen last), so a
 * drag costs the connectors it crosses and never the board. Only connectors that meet the view
 * are worked out; one scrolled in later catches up on its first frame in view. At most
 * MAX_JUMPS arcs are drawn in all: the rest are plain crossings. Pure, so tests and the scene
 * share it without a renderer.
 *
 * ```mermaid
 * flowchart LR
 *   CHANGED["Connectors routed again"] --> NEAR["Jumping connectors that meet them or the old place"]
 *   NEAR -->|"grid query, below only"| BELOW["Lines drawn below"]
 *   BELOW -->|"crossings, kept off corners and ends"| ARCS["Semicircles in the line"]
 *   ARCS -->|"routes.draw"| LAYERS["Every layer draws the new path"]
 * ```
 */
import type { ConnectorPath, PathPoint } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";
import { rectsMeet } from "./connectorDrawing.ts";
import type { RectGrid } from "./rectGrid.ts";

/**
 * The most arcs drawn on the board at once. Crossings past it are plain, so a board of thousands
 * of crossing lines stays within a frame.
 */
export const MAX_JUMPS = 500;

/**
 * How many straight pieces a semicircle is drawn in.
 */
export const ARC_STEPS = 8;

/**
 * The most lines below one that are read for its crossings.
 */
export const MAX_LINES_BELOW = 256;

/**
 * The most pieces of one line that are read, its own or one below it.
 */
export const MAX_LINE_POINTS = 256;

/**
 * The radius of a jump on a line `width` board units wide: 1.5 times the width plus 3.
 */
export function jumpRadius(width: number): number {
  return 1.5 * width + 3;
}

/**
 * A line with its jumps: the points to draw, and how many arcs it holds.
 */
export interface JumpedLine {
  readonly line: readonly PathPoint[];
  readonly jumps: number;
}

/**
 * Whether every point of `line` has coordinates that are numbers.
 */
function finiteLine(line: readonly PathPoint[]): boolean {
  return line.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
}

/**
 * Where segment `from`..`to` crosses segment `other`..`next`, as the distance along the first
 * from `from`, or null when they are parallel or do not cross. The second segment takes its
 * start and not its end, so a crossing at a corner of a line below is counted once.
 */
export function crossingAlong(
  from: PathPoint,
  to: PathPoint,
  other: PathPoint,
  next: PathPoint,
): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const ex = next.x - other.x;
  const ey = next.y - other.y;
  const turn = dx * ey - dy * ex;
  const length = Math.hypot(dx, dy);
  // Parallel, or so nearly parallel that the point is only noise.
  if (length === 0 || Math.abs(turn) <= 1e-9 * length * Math.hypot(ex, ey)) return null;
  const gapX = other.x - from.x;
  const gapY = other.y - from.y;
  const along = (gapX * ey - gapY * ex) / turn;
  const across = (gapX * dy - gapY * dx) / turn;
  if (!(along > 0 && along < 1 && across >= 0 && across < 1)) return null;
  return along * length;
}

/**
 * The arc over a crossing `at` along segment `from`..`to`: ARC_STEPS + 1 points from one radius
 * before the crossing to one after, bulging to the side a line running right (or down, when
 * vertical) bulges up (or right) whichever way this one runs.
 */
export function arcPoints(
  from: PathPoint,
  to: PathPoint,
  at: number,
  radius: number,
): PathPoint[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;
  const flip = ux < 0 || (ux === 0 && uy < 0) ? -1 : 1;
  const vx = flip * uy;
  const vy = flip * -ux;
  const centerX = from.x + ux * at;
  const centerY = from.y + uy * at;
  const points: PathPoint[] = [];
  for (let step = 0; step <= ARC_STEPS; step++) {
    const angle = Math.PI * step / ARC_STEPS;
    const back = -radius * Math.cos(angle);
    const out = radius * Math.sin(angle);
    points.push({ x: centerX + ux * back + vx * out, y: centerY + uy * back + vy * out });
  }
  return points;
}

/**
 * The distances along segment `from`..`to` where it crosses any line of `below` with room for a
 * whole arc, nearest first and at least two radii apart. A crossing nearer an end than a radius
 * is left plain, as is one so close to another that the arcs would overlap.
 */
function arcSites(
  from: PathPoint,
  to: PathPoint,
  below: readonly (readonly PathPoint[])[],
  radius: number,
): number[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const found: number[] = [];
  for (const line of below) {
    const pieces = Math.min(line.length - 1, MAX_LINE_POINTS);
    for (let at = 0; at < pieces; at++) {
      const start = line[at];
      const end = line[at + 1];
      if (start === undefined || end === undefined) continue;
      const along = crossingAlong(from, to, start, end);
      if (along !== null && along >= radius && along <= length - radius) found.push(along);
    }
  }
  found.sort((one, other) => one - other);
  const kept: number[] = [];
  for (const along of found) {
    const last = kept.at(-1);
    if (last === undefined || along - last >= 2 * radius) kept.push(along);
  }
  return kept;
}

/**
 * `line` with a semicircle over each place it crosses a line of `below`, at most `limit` arcs, or
 * null when it takes none (no crossing, a line that is not numbers, or no budget). A line with
 * more than MAX_LINE_POINTS pieces takes its first MAX_LINE_POINTS only.
 */
export function jumpedLine(
  line: readonly PathPoint[],
  width: number,
  below: readonly (readonly PathPoint[])[],
  limit: number,
): JumpedLine | null {
  if (!(limit > 0) || line.length < 2 || !Number.isFinite(width) || !finiteLine(line)) return null;
  const radius = jumpRadius(width);
  const read = below.slice(0, MAX_LINES_BELOW).filter(finiteLine);
  const drawn: PathPoint[] = [];
  const first = line[0];
  if (first === undefined) return null;
  drawn.push(first);
  let jumps = 0;
  const pieces = Math.min(line.length - 1, MAX_LINE_POINTS);
  for (let at = 0; at < line.length - 1; at++) {
    const from = line[at];
    const to = line[at + 1];
    if (from === undefined || to === undefined) continue;
    const sites = at < pieces ? arcSites(from, to, read, radius) : [];
    for (const site of sites) {
      if (jumps >= limit) break;
      drawn.push(...arcPoints(from, to, site, radius));
      jumps++;
    }
    drawn.push(to);
  }
  return jumps === 0 ? null : { line: drawn, jumps };
}

/**
 * The path with `line` in place of its own, its bounds grown by `radius` on every side to hold
 * the arcs.
 */
export function withLine(
  path: ConnectorPath,
  line: readonly PathPoint[],
  radius: number,
): ConnectorPath {
  const { x, y, w, h } = path.bounds;
  return {
    ...path,
    line,
    bounds: { x: x - radius, y: y - radius, w: w + 2 * radius, h: h + 2 * radius },
  };
}

/**
 * What the pass reads and writes on the scene's behalf, named so a test stands in plain ones.
 */
export interface JumpScene {
  /**
   * Each connector's path as drawn now.
   */
  readonly paths: ReadonlyMap<string, ConnectorPath>;
  /**
   * Draws connector `id` along `path` in place of its own.
   */
  draw(id: string, path: ConnectorPath): void;
  /**
   * The connectors' bounding boxes, in drawing order, lowest first.
   */
  readonly grid: RectGrid;
  /**
   * The connectors that jump now: jumps on, a straight or elbowed shape, a solid line.
   */
  readonly jumpers: ReadonlySet<string>;
  /**
   * The board on screen, in board units.
   */
  readonly view: Rect;
}

/**
 * Works out the jumps of the connectors that take them, and keeps each one's path as it ran
 * without arcs.
 */
export class ConnectorJumps {
  readonly #plain = new Map<string, ConnectorPath>();
  readonly #counts = new Map<string, number>();
  readonly #last = new Map<string, Rect>();
  readonly #waiting = new Set<string>();
  #total = 0;
  #primed = false;

  /**
   * How many arcs are drawn now.
   */
  get jumps(): number {
    return this.#total;
  }

  /**
   * How many jumping connectors wait to come into view.
   */
  get waiting(): number {
    return this.#waiting.size;
  }

  /**
   * Works out jumps after a frame's routing: `changed` are the connectors whose paths were just
   * worked out again, or null for every one. Connectors that jump and meet a changed path (where
   * it is and where it was) are worked out again, as are waiting ones now in view.
   */
  pass(scene: JumpScene, changed: Iterable<string> | null): void {
    const idle = scene.jumpers.size === 0 && this.#plain.size === 0;
    if (idle) {
      this.#forget();
      return;
    }
    const all = changed === null || !this.#primed;
    const dirty = all ? [...scene.paths.keys()] : [...changed];
    this.#primed = true;
    for (const id of dirty) this.#unjump(id);
    const targets = all ? new Set(scene.jumpers) : this.#affected(scene, dirty);
    for (const id of this.#waiting) if (this.#seen(scene, id)) targets.add(id);
    for (const id of targets) this.#work(scene, id);
    this.#remember(scene, dirty);
  }

  /**
   * Forgets everything, as a board loaded again does.
   */
  clear(): void {
    this.#forget();
  }

  /**
   * The jumping connectors that meet a changed path, now or at the last pass, or are changed.
   */
  #affected(scene: JumpScene, dirty: readonly string[]): Set<string> {
    const targets = new Set<string>();
    for (const id of dirty) {
      if (scene.jumpers.has(id)) targets.add(id);
      const areas = [scene.paths.get(id)?.bounds, this.#last.get(id)];
      for (const area of areas) {
        if (area === undefined) continue;
        for (const near of scene.grid.query(area)) if (scene.jumpers.has(near)) targets.add(near);
      }
    }
    return targets;
  }

  /**
   * Notes the bounds each changed connector has now, and lets go of those gone.
   */
  #remember(scene: JumpScene, dirty: readonly string[]): void {
    for (const id of dirty) {
      const bounds = (this.#plain.get(id) ?? scene.paths.get(id))?.bounds;
      if (bounds === undefined) this.#last.delete(id);
      else this.#last.set(id, bounds);
    }
    if (scene.jumpers.size === 0 && this.#plain.size === 0) this.#forget();
  }

  /**
   * Whether jumping connector `id` meets the view.
   */
  #seen(scene: JumpScene, id: string): boolean {
    const bounds = (this.#plain.get(id) ?? scene.paths.get(id))?.bounds;
    return bounds !== undefined && rectsMeet(bounds, scene.view);
  }

  /**
   * Drops what is kept of `id`: its path was just worked out afresh, without arcs.
   */
  #unjump(id: string): void {
    this.#plain.delete(id);
    this.#waiting.delete(id);
    this.#total -= this.#counts.get(id) ?? 0;
    this.#counts.delete(id);
  }

  /**
   * Gives jumping connector `id` its arcs, or its plain path back when it takes none now.
   */
  #work(scene: JumpScene, id: string): void {
    const shown = scene.paths.get(id);
    const plain = this.#plain.get(id) ?? shown;
    if (shown === undefined || plain === undefined) return;
    if (!scene.jumpers.has(id) || plain.runs !== null) return this.#restore(scene, id, plain);
    if (!rectsMeet(plain.bounds, scene.view)) {
      this.#waiting.add(id);
      return this.#restore(scene, id, plain);
    }
    this.#waiting.delete(id);
    const own = this.#counts.get(id) ?? 0;
    const below = this.#linesBelow(scene, id, plain);
    const result = jumpedLine(plain.line, plain.width, below, MAX_JUMPS - (this.#total - own));
    if (result === null) return this.#restore(scene, id, plain);
    this.#total += result.jumps - own;
    this.#counts.set(id, result.jumps);
    this.#plain.set(id, plain);
    const radius = jumpRadius(plain.width);
    const path = withLine(plain, result.line, radius);
    scene.draw(id, path);
    scene.grid.set(id, path.bounds);
  }

  /**
   * Puts `plain` back as connector `id`'s path when it holds arcs.
   */
  #restore(scene: JumpScene, id: string, plain: ConnectorPath): void {
    if (this.#plain.delete(id)) {
      scene.draw(id, plain);
      scene.grid.set(id, plain.bounds);
    }
    this.#total -= this.#counts.get(id) ?? 0;
    this.#counts.delete(id);
  }

  /**
   * The lines drawn below connector `id` that meet its path, each as it runs without arcs.
   */
  #linesBelow(scene: JumpScene, id: string, plain: ConnectorPath): (readonly PathPoint[])[] {
    const radius = jumpRadius(plain.width);
    const { x, y, w, h } = plain.bounds;
    const area = { x: x - radius, y: y - radius, w: w + 2 * radius, h: h + 2 * radius };
    const below: (readonly PathPoint[])[] = [];
    for (const other of scene.grid.inOrder(area)) {
      if (other === id || below.length >= MAX_LINES_BELOW) break;
      const path = this.#plain.get(other) ?? scene.paths.get(other);
      if (path !== undefined) below.push(path.line);
    }
    return below;
  }

  #forget(): void {
    this.#plain.clear();
    this.#counts.clear();
    this.#last.clear();
    this.#waiting.clear();
    this.#total = 0;
    this.#primed = false;
  }
}
