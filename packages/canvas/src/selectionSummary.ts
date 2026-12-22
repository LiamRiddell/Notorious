/**
 * @module
 * What every frame and every pointer move asks about the selection (#1105): the box each selected
 * block is outlined by, the box around them all, the outermost blocks (those with no selected
 * frame or group around them), whether any is free to be moved, and whether the outermost are all
 * free and any can be turned. With a large selection (select all on a board of 10,000 blocks)
 * working these out costs the size of the selection, so the scene works them out once and keeps
 * them until the board, the selection or what is drawn ahead of the board changes (`version`),
 * and the overlay, the handles' hit test and the rotate handle's hover all read the same answer.
 *
 * ```mermaid
 * flowchart LR
 *   FRAME["A frame or a pointer move"] --> CACHE{"Same version and selection?"}
 *   CACHE -->|"yes"| KEPT["The summary kept"]
 *   CACHE -->|"no, or an edit is open"| WORK["Boxes, bounds, outermost, locks"]
 *   WORK --> KEPT
 * ```
 */
import { EnteredMemo } from "./enteredMemo.ts";
import type { Rect } from "./camera.ts";
import type { OutlineRing, SelectionOffset } from "./blocks/drawing.ts";
import { boundsOf } from "./selectionGeometry.ts";

/**
 * What the summary is worked out from, as the scene holds it.
 */
export interface SelectionSource {
  /**
   * The selected ids in the order they were selected.
   */
  readonly selection: readonly string[];
  /**
   * The same ids as a set.
   */
  readonly selected: ReadonlySet<string>;
  /**
   * The box block `id` is outlined by, or undefined when it is not on the board.
   */
  rect(id: string): Rect | undefined;
  /**
   * The id of the frame or group holding block `id`, or null for none.
   */
  parent(id: string): string | null;
  /**
   * Whether block `id` is locked in place.
   */
  locked(id: string): boolean;
  /**
   * Whether block `id` is of a kind that can be turned.
   */
  rotatable(id: string): boolean;
  /**
   * Where block `id`'s selection line sits and the radius of its corners in board units, from its
   * kind's rules (ADR-0418); on the edge with square corners when absent.
   */
  outline?(id: string): {
    readonly offset: SelectionOffset;
    readonly radius: number;
    /**
     * The block's true edge when it is not its box (#1825), which the line follows.
     */
    readonly ring?: OutlineRing | undefined;
  };
}

/**
 * A selected block's box as its selection line is drawn (ADR-0418): whether the line sits
 * outside its edge, and the radius in board units the line's corners follow on its edge. An
 * outset line keeps square corners, as the reference whiteboard's selection box round a sticky has.
 */
export interface OutlinedRect extends Rect {
  readonly outset: boolean;
  readonly radius: number;
  readonly ring?: OutlineRing | undefined;
}

/**
 * The answers every frame and pointer move reads.
 */
export interface SelectionSummary {
  /**
   * The box of each selected block that is on the board, in selection order.
   */
  readonly rects: readonly OutlinedRect[];
  /**
   * The box around `rects`, or undefined for none.
   */
  readonly bounds: Rect | undefined;
  /**
   * The selected blocks with no selected frame or group around them, in selection order.
   */
  readonly outermost: readonly string[];
  /**
   * Whether any selected block is free to be moved (not locked in place).
   */
  readonly anyFree: boolean;
  /**
   * Whether any outermost block is locked in place.
   */
  readonly outermostLocked: boolean;
  /**
   * Whether any outermost block is of a kind that can be turned.
   */
  readonly outermostRotatable: boolean;
  /**
   * Whether any selected block's line sits outside its edge, so the box and the handles of the
   * selection sit `selection-offset-outset` out too, round every line (ADR-0418).
   */
  readonly outset: boolean;
}

/**
 * The summary of a selection, worked out in one pass over it.
 */
export function summarizeSelection(source: SelectionSource): SelectionSummary {
  const rects: OutlinedRect[] = [];
  let outset = false;
  const outermost: string[] = [];
  let anyFree = false;
  let outermostLocked = false;
  let outermostRotatable = false;
  // One set for every walk up a block's frames, emptied between blocks.
  const seen = new Set<string>();
  for (const id of source.selection) {
    const rect = source.rect(id);
    if (rect !== undefined) {
      const outlined = outlinedRect(rect, source.outline?.(id));
      if (outlined.outset) outset = true;
      rects.push(outlined);
    }
    const locked = source.locked(id);
    if (!locked) anyFree = true;
    if (insideSelected(id, source, seen)) continue;
    outermost.push(id);
    if (locked) outermostLocked = true;
    if (source.rotatable(id)) outermostRotatable = true;
  }
  return {
    rects,
    bounds: boundsOf(rects),
    outermost,
    anyFree,
    outermostLocked,
    outermostRotatable,
    outset,
  };
}

/**
 * `rect` with how its kind's selection line is drawn: outside it with square corners, or on its
 * edge following `radius`. A radius that is not a finite number above 0 is a square corner.
 */
function outlinedRect(
  rect: Rect,
  outline: ReturnType<NonNullable<SelectionSource["outline"]>> | undefined,
): OutlinedRect {
  const outset = outline?.offset === "outset";
  const radius = outline === undefined || outset || !(outline.radius > 0) ? 0 : outline.radius;
  return {
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    outset,
    radius: Number.isFinite(radius) ? radius : 0,
    ...(outline?.ring === undefined ? {} : { ring: outline.ring }),
  };
}

/**
 * Whether a frame or group holding block `id`, at any depth, is selected too. A frame named twice
 * in the chain ends the walk, so a loop in hostile data never hangs it.
 */
function insideSelected(id: string, source: SelectionSource, seen: Set<string>): boolean {
  seen.clear();
  let parent = source.parent(id);
  while (parent !== null && !seen.has(parent)) {
    if (source.selected.has(parent)) return true;
    seen.add(parent);
    parent = source.parent(parent);
  }
  return false;
}

/**
 * What a kept summary was worked out for: the scene's change counter and the selection as the
 * scene held it. A summary is read again when either is not the same object or number.
 */
interface Kept {
  readonly version: number;
  readonly selection: readonly string[];
  readonly summary: SelectionSummary;
}

/**
 * Keeps the last summary while nothing it depends on changed.
 */
export class SelectionSummaries {
  #kept: Kept | null = null;
  #worked = 0;
  #entered = new EnteredMemo();

  /**
   * How many summaries were worked out, for tests.
   */
  get worked(): number {
    return this.#worked;
  }

  /**
   * The summary of `source` at `version`: the one kept when the version and the selection are the
   * ones it was worked out for, else a fresh one, which is kept. With `live` (an edit is open,
   * and a card grows with its text without the version changing) it is always worked out afresh
   * and nothing is kept. With `asDrawn` (a pointer move hit testing the handles, #3212) the one kept
   * for this selection is read whatever the version: a move over a selection of 10,000 would work
   * the whole summary out again after each change of the board, and the person points at the
   * handles as they were drawn; the next frame's draw reads the true one.
   */
  read(
    version: number,
    source: SelectionSource,
    live: boolean,
    asDrawn = false,
  ): SelectionSummary {
    const kept = this.#kept;
    const current = kept !== null && (asDrawn || kept.version === version);
    if (!live && current && kept.selection === source.selection) return kept.summary;
    this.#worked++;
    const summary = summarizeSelection(source);
    this.#kept = live ? null : { version, selection: source.selection, summary };
    return summary;
  }

  /**
   * The group the selection has entered (`EnteredMemo`), kept like the summary.
   */
  entered(
    selection: readonly string[],
    version: number,
    parentOf: (id: string) => string | null,
    gathers: (id: string) => boolean,
  ): string | null {
    return this.#entered.read(selection, version, parentOf, gathers);
  }

  /**
   * Lets the kept summary go.
   */
  clear(): void {
    this.#kept = null;
  }
}

/**
 * The selected connectors to mark (#1105): all of them when there are no more than `untested`,
 * else those `near` lists (the ones whose paths are on screen), in selection order.
 */
export function markedLines(
  selection: readonly string[],
  near: () => { has(id: string): boolean },
  untested: number,
): readonly string[] {
  if (selection.length <= untested) return selection;
  const on = near();
  return selection.filter((id) => on.has(id));
}
