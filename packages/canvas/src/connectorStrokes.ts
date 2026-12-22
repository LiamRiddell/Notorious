/**
 * @module
 * The connectors in the Pixi layer below the card level (#159), cut into square tiles of the
 * board so a change redraws only the tiles it touched. Pixi bakes a stroke's width into its
 * triangles, so before, every patch and every eighth of a doubling of the zoom built all 5,000
 * lines and arrowheads again in one frame. Now each tile has a Graphics for its lines and one for
 * its arrowheads, kept in two containers (all lines, then all arrowheads), so the GPU still draws
 * every line in one call and every arrowhead in another. The scene hands over each connector
 * whose path changed (`set`), and a frame redraws only the tiles a changed path left or joined,
 * and every tile when the look changed (`paint`). Where a connector is a pixel wide on screen
 * its lines are drawn as Pixi pixel lines, start to tip, which never depend on the zoom, so
 * zooming out redraws only the arrowheads; far out there are none, and a zoom redraws nothing.
 *
 * Connectors drawn alike share tiles (ADR-0100): a tile holds the connectors of one look, named
 * by the scene's group key (color, width, opacity), so a board of lines drawn alike keeps its two
 * draw calls and a restyled connector moves to its look's tile.
 *
 * Only the tiles on screen are drawn (#42, ADR-0141): each tile keeps the rectangle its paths
 * cover, a line that leaves its tile included, and `cull` hides every tile whose rectangle misses
 * the view, so a pan across a board of 10,000 connectors hands the GPU only the tiles it shows.
 * A hidden tile is not drawn again as its paths or the zoom change; it catches up on the frame it
 * shows, so a zoom step close in builds the few tiles on screen, not all of them.
 */
import { Container, Graphics } from "pixi.js";
import type { ConnectorPath } from "@notorious/model/blocks";
import type { Rect } from "./camera.ts";
import { rectsMeet } from "./connectorDrawing.ts";
import { hasCapPart, type PathTarget, traceCaps, traceLines } from "./connectorDrawing.ts";

/**
 * The side of one tile, in board units.
 */
export const TILE = 4_096;

/**
 * How one group's strokes are drawn: the width in board units, whether lines are a pixel wide on
 * screen (drawn from start to tip at one pixel whatever the zoom), whether caps are drawn, the
 * color, the opacity (1 when left out), and the board's color an open cap is filled with.
 */
export interface StrokeLook {
  readonly width: number;
  readonly pixel: boolean;
  readonly arrows: boolean;
  readonly color: number;
  readonly opacity?: number;
  readonly board?: number;
  /**
   * Whether the lines have round ends, a dotted line's dots (#96).
   */
  readonly round?: boolean;
}

/**
 * The look of each group, by its key: one look for every group, or a lookup.
 */
export type StrokeLooks = StrokeLook | ((group: string) => StrokeLook);

/**
 * One tile's drawings, the paths it holds by connector, whether its lines or its arrowheads are
 * to be drawn again, the look it was drawn with, and the rectangle its paths cover (null while
 * it holds none whose rectangle is a number).
 */
interface Tile {
  readonly group: string;
  readonly lines: Graphics;
  readonly arrows: Graphics;
  readonly paths: Map<string, ConnectorPath>;
  linesStale: boolean;
  arrowsStale: boolean;
  look: StrokeLook | null;
  bounds: Rect | null;
  boundsStale: boolean;
}

/**
 * How far past the screen's edge, in screen pixels, a tile still shows: a pixel line is drawn a
 * pixel wide whatever the zoom, so far out it reaches past the rectangle its path covers.
 */
export const CULL_MARGIN = 2;

/**
 * The area tiles are culled to: `view` grown by CULL_MARGIN screen pixels at `zoom` on each side.
 * A zoom that is not a number above zero grows it by nothing.
 */
export function cullArea(view: Rect, zoom: number): Rect {
  const margin = zoom > 0 && Number.isFinite(zoom) ? CULL_MARGIN / zoom : 0;
  return {
    x: view.x - margin,
    y: view.y - margin,
    w: view.w + 2 * margin,
    h: view.h + 2 * margin,
  };
}

/**
 * The rectangle every path of `paths` covers, or null when none covers one that is a number.
 */
export function boundsOfPaths(paths: Iterable<ConnectorPath>): Rect | null {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const { bounds } of paths) {
    // A rectangle that is not a number covers nowhere a view can meet.
    if (!Number.isFinite(bounds.x + bounds.y + bounds.w + bounds.h)) continue;
    left = Math.min(left, bounds.x);
    top = Math.min(top, bounds.y);
    right = Math.max(right, bounds.x + bounds.w);
    bottom = Math.max(bottom, bounds.y + bounds.h);
  }
  return left > right ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The tile a path belongs to, by where it starts; a start that is not a number goes to the
 * origin's tile.
 */
export function tileOf(path: ConnectorPath, group = ""): string {
  const column = Number.isFinite(path.start.x) ? Math.floor(path.start.x / TILE) : 0;
  const row = Number.isFinite(path.start.y) ? Math.floor(path.start.y / TILE) : 0;
  return group === "" ? `${column},${row}` : `${column},${row} ${group}`;
}

/**
 * Traces each path's line from its start to its tip, as pixel lines draw it.
 */
function traceToTips(target: PathTarget, paths: Iterable<ConnectorPath>): void {
  for (const path of paths) {
    // A dashed or dotted line keeps its runs a pixel wide, and a line a clipping frame cut (#1102)
    // its cut stretches; a solid one runs start to tip.
    if (path.runs !== null || path.clip !== undefined) {
      traceLines(target, [path]);
      continue;
    }
    target.moveTo(path.start.x, path.start.y);
    // Through every corner of an elbowed line (#57).
    for (let at = 1; at < path.line.length - 1; at++) {
      const point = path.line[at];
      if (point !== undefined) target.lineTo(point.x, point.y);
    }
    target.lineTo(path.end.x, path.end.y);
  }
}

/**
 * Whether the lines drawn with `last` must be drawn again for `look`: another color, pixel lines
 * or not, or another width for lines drawn at their width.
 */
export function linesRestyled(last: StrokeLook | null, look: StrokeLook): boolean {
  return last === null || last.color !== look.color || last.pixel !== look.pixel ||
    (last.opacity ?? 1) !== (look.opacity ?? 1) || last.round !== look.round ||
    (!look.pixel && last.width !== look.width);
}

/**
 * Whether the arrowheads drawn with `last` must be drawn again for `look`: another color, shown
 * or not, or another width while shown.
 */
export function arrowsRestyled(last: StrokeLook | null, look: StrokeLook): boolean {
  return last === null || last.color !== look.color || last.arrows !== look.arrows ||
    (last.opacity ?? 1) !== (look.opacity ?? 1) || last.board !== look.board ||
    (look.arrows && last.width !== look.width);
}

/**
 * Draws the caps of `paths` into `graphics` in `look`: the solid outlines filled, the open ones
 * filled in the board's color and edged, the runs stroked.
 */
function paintCaps(graphics: Graphics, paths: Iterable<ConnectorPath>, look: StrokeLook): void {
  const list = [...paths];
  const alpha = look.opacity ?? 1;
  if (hasCapPart(list, "solid")) {
    traceCaps(graphics, list, "solid");
    graphics.fill({ color: look.color, alpha });
  }
  if (hasCapPart(list, "hollow")) {
    traceCaps(graphics, list, "hollow");
    graphics.fill({ color: look.board ?? 0xffffff, alpha });
    graphics.stroke({ width: look.width, color: look.color, alpha, join: "miter" });
  }
  if (hasCapPart(list, "strokes")) {
    traceCaps(graphics, list, "strokes");
    graphics.stroke({ width: look.width, color: look.color, alpha, cap: "butt", join: "miter" });
  }
}

/**
 * The connectors drawn by Pixi, a tile at a time.
 */
export class ConnectorStrokes {
  readonly container = new Container();
  readonly #lines = new Container();
  readonly #arrows = new Container();
  readonly #tiles = new Map<string, Tile>();
  /**
   * Each connector's path as handed over, and the tile it is in.
   */
  readonly #paths = new Map<string, ConnectorPath>();
  readonly #tileKeys = new Map<string, string>();
  /**
   * How many tiles drew their lines or arrowheads again so far, for tests.
   */
  #redrawn = 0;
  /**
   * The view the tiles were last culled to, or null to show every tile.
   */
  #view: Rect | null = null;

  constructor() {
    this.container.addChild(this.#lines, this.#arrows);
  }

  /**
   * Takes connector `id`'s path now, drawn in the look of `group`, or null when it draws nothing.
   * The same path in the same group again changes nothing; another marks the tiles it left and
   * joined to be drawn again.
   */
  set(id: string, path: ConnectorPath | null, group = ""): void {
    const old = this.#paths.get(id) ?? null;
    const oldKey = this.#tileKeys.get(id);
    const newKey = path === null ? undefined : tileOf(path, group);
    if (old === path && oldKey === newKey) return;
    // A line from the same start to the same tip in the same tile draws the same pixel line.
    const moved = old === null || path === null || old.start !== path.start ||
      old.end !== path.end || oldKey !== newKey;
    if (oldKey !== undefined) {
      const tile = this.#tiles.get(oldKey);
      if (tile !== undefined) {
        tile.paths.delete(id);
        tile.arrowsStale = true;
        tile.boundsStale = true;
        if (moved) tile.linesStale = true;
      }
    }
    if (path === null || newKey === undefined) {
      this.#paths.delete(id);
      this.#tileKeys.delete(id);
      return;
    }
    const tile = this.#tiles.get(newKey) ?? this.#tile(newKey, group);
    tile.paths.set(id, path);
    tile.arrowsStale = true;
    tile.boundsStale = true;
    if (moved) tile.linesStale = true;
    this.#paths.set(id, path);
    this.#tileKeys.set(id, newKey);
  }

  /**
   * Lets go of every connector not among `ids`.
   */
  keepOnly(ids: { has(id: string): boolean }): void {
    for (const id of [...this.#paths.keys()]) if (!ids.has(id)) this.set(id, null);
  }

  /**
   * Draws again the tiles whose paths changed, and every tile whose group's look changed what it
   * shows. A tile left with no path goes.
   */
  paint(looks: StrokeLooks): void {
    for (const [key, tile] of this.#tiles) {
      if (tile.paths.size === 0) {
        tile.lines.destroy();
        tile.arrows.destroy();
        this.#tiles.delete(key);
        continue;
      }
      // A tile whose paths changed covers a rectangle of its own again.
      if (tile.boundsStale) {
        tile.bounds = boundsOfPaths(tile.paths.values());
        tile.boundsStale = false;
      }
      this.#show(tile);
      // A tile off screen keeps what it owes until it is shown (#42).
      if (tile.lines.visible) {
        this.#draw(tile, typeof looks === "function" ? looks(tile.group) : looks);
      }
    }
  }

  /**
   * Draws again what `tile` owes in `look`: its lines when its paths moved or their look changed,
   * its arrowheads when its paths changed or their look did.
   */
  #draw(tile: Tile, look: StrokeLook): void {
    const lines = tile.linesStale || linesRestyled(tile.look, look);
    // Arrowheads off before and now have nothing to draw again, whatever changed.
    const arrowsShown = look.arrows || tile.look?.arrows !== false;
    const arrows = (tile.arrowsStale && arrowsShown) || arrowsRestyled(tile.look, look);
    if (lines) {
      tile.lines.clear();
      const alpha = look.opacity ?? 1;
      if (look.pixel) {
        traceToTips(tile.lines, tile.paths.values());
        tile.lines.stroke({ width: 1, color: look.color, alpha, pixelLine: true });
      } else {
        traceLines(tile.lines, tile.paths.values());
        const cap = look.round === true ? "round" : "butt";
        tile.lines.stroke({ width: look.width, color: look.color, alpha, cap });
      }
    }
    if (arrows) {
      tile.arrows.clear();
      if (look.arrows) paintCaps(tile.arrows, tile.paths.values(), look);
    }
    if (lines || arrows) this.#redrawn++;
    tile.linesStale = false;
    tile.arrowsStale = false;
    tile.look = look;
  }

  /**
   * Shows only the tiles whose paths meet `view`, in board units, or every tile with null. A
   * hidden tile is drawn again by the next `paint` once it shows, if its paths or look changed
   * while it was hidden.
   */
  cull(view: Rect | null): void {
    this.#view = view;
    for (const tile of this.#tiles.values()) this.#show(tile);
  }

  /**
   * How many tiles are shown.
   */
  get shown(): number {
    let shown = 0;
    for (const tile of this.#tiles.values()) if (tile.lines.visible) shown++;
    return shown;
  }

  /**
   * Takes every connector off, keeping nothing drawn.
   */
  clear(): void {
    for (const tile of this.#tiles.values()) {
      tile.lines.destroy();
      tile.arrows.destroy();
    }
    this.#tiles.clear();
    this.#paths.clear();
    this.#tileKeys.clear();
  }

  /**
   * How many tiles drew again so far.
   */
  get redrawn(): number {
    return this.#redrawn;
  }

  /**
   * How many tiles hold connectors.
   */
  get tiles(): number {
    return this.#tiles.size;
  }

  /**
   * Shows `tile` when the view meets the rectangle its paths cover, or when there is no view.
   */
  #show(tile: Tile): void {
    const view = this.#view;
    const shown = view === null || (tile.bounds !== null && rectsMeet(tile.bounds, view));
    tile.lines.visible = shown;
    tile.arrows.visible = shown;
  }

  /**
   * A new, empty tile.
   */
  #tile(key: string, group: string): Tile {
    const tile: Tile = {
      group,
      lines: new Graphics(),
      arrows: new Graphics(),
      paths: new Map(),
      linesStale: true,
      arrowsStale: true,
      look: null,
      bounds: null,
      boundsStale: true,
    };
    this.#lines.addChild(tile.lines);
    this.#arrows.addChild(tile.arrows);
    this.#tiles.set(key, tile);
    return tile;
  }
}
