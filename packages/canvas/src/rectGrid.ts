/**
 * @module
 * A grid of rectangles by id (#42): each id is listed in the cells of `gridCells` its rectangle
 * covers, or apart when it covers too many, so the ids whose rectangles meet an area are found
 * from the cells the area covers, without a walk over every id. The connectors keep one of these
 * twice: the scene's, by the rectangle each path covers, so a frame draws only the connectors on
 * screen; and burial's (ADR-0125), by the same rectangle stepped out, so a changed card finds the
 * connectors it may cover.
 *
 * Each id keeps the place it was first set at, so `inOrder` answers the ids meeting an area in
 * one order whatever cells the area covers: a pan never changes which of two crossing lines is
 * drawn on top.
 *
 * ```mermaid
 * flowchart LR
 *   SET["set(id, rect)"] --> CELLS["Cells it covers"]
 *   SET -->|"too many cells"| APART["Kept apart"]
 *   AREA["An area"] -->|"its cells"| CELLS
 *   AREA --> APART
 *   CELLS & APART --> MEET["The ids whose rectangles meet it"]
 * ```
 */
import { sameRect } from "@notorious/common";
import type { Rect } from "./camera.ts";
import { rectsMeet } from "./connectorDrawing.ts";
import { gridCells } from "./spatialIndex.ts";

/**
 * One id's rectangle and the place it was first set at.
 */
interface Placed {
  readonly rect: Rect;
  readonly order: number;
}

/**
 * Rectangles by id in a uniform grid.
 */
export class RectGrid {
  readonly #placed = new Map<string, Placed>();
  readonly #cells = new Map<string, Set<string>>();
  readonly #large = new Set<string>();
  #next = 0;

  /**
   * How many ids the grid holds.
   */
  get size(): number {
    return this.#placed.size;
  }

  /**
   * The rectangle of `id`, or undefined when the grid does not hold it.
   */
  rect(id: string): Rect | undefined {
    return this.#placed.get(id)?.rect;
  }

  /**
   * Puts `id` at `rect`, keeping its place in the order when it is already held.
   */
  set(id: string, rect: Rect): void {
    const known = this.#placed.get(id);
    if (known !== undefined) {
      if (sameRect(known.rect, rect)) return;
      this.#unlist(id, known.rect);
    }
    this.#placed.set(id, { rect, order: known?.order ?? this.#next++ });
    this.#list(id, rect);
  }

  /**
   * Takes `id` out; set again, it goes last in the order.
   */
  delete(id: string): void {
    const known = this.#placed.get(id);
    if (known === undefined) return;
    this.#unlist(id, known.rect);
    this.#placed.delete(id);
  }

  /**
   * Takes out every id `ids` does not hold.
   */
  keepOnly(ids: { has(id: string): boolean }): void {
    for (const id of [...this.#placed.keys()]) if (!ids.has(id)) this.delete(id);
  }

  /**
   * Takes every id out.
   */
  clear(): void {
    this.#placed.clear();
    this.#cells.clear();
    this.#large.clear();
    this.#next = 0;
  }

  /**
   * The ids whose rectangles meet `area`, in no set order. An area too large for the grid is
   * checked against every id, which only happens when most of the board is in it.
   */
  query(area: Rect): Set<string> {
    const found = new Set<string>();
    const consider = (id: string) => {
      const placed = this.#placed.get(id);
      if (placed !== undefined && rectsMeet(placed.rect, area)) found.add(id);
    };
    const cells = gridCells(area);
    if (cells === null) {
      for (const id of this.#placed.keys()) consider(id);
      return found;
    }
    for (const cell of cells) for (const id of this.#cells.get(cell) ?? []) consider(id);
    for (const id of this.#large) consider(id);
    return found;
  }

  /**
   * The ids whose rectangles meet `area`, each in the place it was first set at.
   */
  inOrder(area: Rect): string[] {
    const found = [...this.query(area)];
    const orderOf = (id: string) => this.#placed.get(id)?.order ?? 0;
    return found.sort((left, right) => orderOf(left) - orderOf(right));
  }

  /**
   * Lists `id` in the cells `rect` covers, or apart when it covers too many.
   */
  #list(id: string, rect: Rect): void {
    const cells = gridCells(rect);
    if (cells === null) {
      this.#large.add(id);
      return;
    }
    for (const cell of cells) {
      let members = this.#cells.get(cell);
      if (members === undefined) this.#cells.set(cell, members = new Set());
      members.add(id);
    }
  }

  /**
   * Takes `id` out of the cells `rect` covers.
   */
  #unlist(id: string, rect: Rect): void {
    this.#large.delete(id);
    for (const cell of gridCells(rect) ?? []) {
      const members = this.#cells.get(cell);
      members?.delete(id);
      if (members?.size === 0) this.#cells.delete(cell);
    }
  }
}
