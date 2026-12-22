/**
 * @module
 * The blocks whose kind draws a name above them (a frame's), kept as blocks arrive, with where
 * each is on the board (#1315). Every cull names the labeled blocks on screen. Up close and in the
 * middle the blocks on screen are known, and the fewer of them and the labeled blocks is walked
 * (`takeOnScreen`); far out they are not, and the labeled blocks meeting the screen come from a
 * grid of the labeled blocks alone, so a board of 1,000 frames zoomed in on one reads that one,
 * whatever the board holds.
 *
 * ```mermaid
 * flowchart LR
 *   ARRIVED["A block arrives or is measured"] -->|"mark, place"| LABELED["Labeled ids and their grid"]
 *   LEFT["A block leaves"] -->|"delete"| LABELED
 *   VISIBLE["Blocks on screen, middle and near"] -->|"within"| FEWER["The fewer of the two walked"]
 *   LABELED --> FEWER
 *   AREA["The screen far out"] -->|"drawnMeeting"| GRID["Grid cells it covers, and blocks moving"]
 *   LABELED --> GRID
 *   FEWER & GRID --> NAMES["The names drawn"]
 * ```
 */
import type { Rect } from "./camera.ts";
import { rectsMeet } from "./connectorDrawing.ts";
import { takeOnScreen } from "./onScreenMarks.ts";
import { RectGrid } from "./rectGrid.ts";

/**
 * The labeled blocks and the grid of where each sits on the board.
 */
export class LabeledBlocks {
  readonly #ids = new Set<string>();
  readonly #grid = new RectGrid();
  readonly #unindexed: (id: string) => boolean;

  /**
   * Labeled blocks that start with none. `unindexed` says whether a block is one the spatial index
   * never holds (a group), the only kind `within` adds when it is off the visible set; with none
   * given every block counts.
   */
  constructor(unindexed: (id: string) => boolean = () => true) {
    this.#unindexed = unindexed;
  }

  /**
   * The ids of the labeled blocks.
   */
  get ids(): ReadonlySet<string> {
    return this.#ids;
  }

  /**
   * How many blocks are labeled.
   */
  get size(): number {
    return this.#ids.size;
  }

  /**
   * Whether block `id` draws a name.
   */
  has(id: string): boolean {
    return this.#ids.has(id);
  }

  /**
   * Notes whether block `id` draws a name, as it arrives or as a patch changes its kind. A block
   * that stops drawing one leaves the grid too.
   */
  mark(id: string, labeled: boolean): void {
    if (labeled) {
      this.#ids.add(id);
      return;
    }
    this.#ids.delete(id);
    this.#grid.delete(id);
  }

  /**
   * Puts labeled block `id` at `rect`, its rectangle as the board holds it, each time that
   * changes (it moved, was resized or measured). A block not labeled is left out.
   */
  place(id: string, rect: Rect): void {
    if (this.#ids.has(id)) this.#grid.set(id, rect);
  }

  /**
   * Forgets a block that left the board.
   */
  delete(id: string): void {
    this.#ids.delete(id);
    this.#grid.delete(id);
  }

  /**
   * Forgets every block, for a board loaded whole.
   */
  clear(): void {
    this.#ids.clear();
    this.#grid.clear();
  }

  /**
   * The labeled blocks among `visible`, the blocks on screen: the fewer of the two is walked and
   * the other asked, so a cull zoomed in on one of 1,000 frames reads one id, and a board with a
   * few frames zoomed out reads those few. `kept` names blocks that are shown though they are
   * not among `visible`, as a group's header is while it is selected or hovered (a group draws
   * nothing and is never indexed, ADR-0126, ADR-0455): those of them labeled that the `unindexed`
   * test, given at construction, says are such blocks are added, and no other, so a selection of
   * 10,000 notes adds none (#2682).
   */
  within(visible: ReadonlySet<string>, kept: Iterable<string> = []): string[] {
    const found = takeOnScreen(this.#ids, visible, Number.POSITIVE_INFINITY, (id) => id);
    for (const id of kept) {
      if (this.#ids.has(id) && !visible.has(id) && this.#unindexed(id)) found.push(id);
    }
    return found;
  }

  /**
   * The labeled blocks drawn meeting `area`, far out, where the blocks on screen are not listed.
   * The grid gives those placed meeting it and `moving` adds the blocks a gesture draws away from
   * their place; `drawn` gives each one's rectangle as drawn, or undefined for a block not drawn
   * (hidden by a frame, a layer or a fold), and only those whose drawn rectangle meets `area` are
   * kept.
   */
  drawnMeeting(
    area: Rect,
    moving: readonly Iterable<string>[],
    drawn: (id: string) => Rect | undefined,
  ): Set<string> {
    const candidates = this.#grid.query(area);
    for (const ids of moving) {
      for (const id of ids) if (this.#ids.has(id)) candidates.add(id);
    }
    const met = new Set<string>();
    for (const id of candidates) {
      const rect = drawn(id);
      if (rect !== undefined && rectsMeet(rect, area)) met.add(id);
    }
    return met;
  }
}
