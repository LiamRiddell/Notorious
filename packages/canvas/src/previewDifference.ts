/**
 * @module
 * The preview difference the overlay draws (#3560): the ids of the blocks a Code Mode preview would
 * add, change and remove, read safely, and the boxes to draw them in. The ids come from outside
 * (the core's snapshot), so they are read through a schema: a list longer than
 * MAX_DIFFERENCE_IDS_READ or an id that is not text is refused whole and clears the difference,
 * whatever it held, rather than being cut to a part nobody chose. An id the board does not have
 * (a block that is not made yet, or one removed while the run was going) draws nothing and is
 * picked up if the block arrives; ids are matched exactly, never folded. A block named under two
 * kinds is drawn as the strongest of them (removed, then changed, then added), and at most
 * MAX_DIFFERENCE_BLOCKS blocks of each kind are drawn. The boxes are rebuilt only when the ids
 * change or a block's box in the index is a different object than it was, so a frame in which
 * nothing changed allocates nothing.
 */
import { check, list, object, optional, text } from "@notorious/validation";
import type { Rect } from "./camera.ts";
import type { DifferencePlan } from "./overlayDifference.ts";

/**
 * The most ids read from one list; a longer list refuses the whole difference.
 */
export const MAX_DIFFERENCE_IDS_READ = 4096;

/**
 * The longest id read, in characters.
 */
export const MAX_DIFFERENCE_ID_LENGTH = 512;

/**
 * The most blocks drawn for each kind.
 */
export const MAX_DIFFERENCE_BLOCKS = 200;

const IDS = optional(list(text({ min: 1, max: MAX_DIFFERENCE_ID_LENGTH }), {
  max: MAX_DIFFERENCE_IDS_READ,
}));

const SETS = object({ added: IDS, changed: IDS, removed: IDS });

/**
 * The three kinds of ids, none when a kind is absent.
 */
export interface DifferenceIds {
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
}

const NO_IDS: DifferenceIds = Object.freeze({ added: [], changed: [], removed: [] });

/**
 * Reads the three lists of ids: each kind's distinct ids, the strongest kind winning an id named
 * twice and at most MAX_DIFFERENCE_BLOCKS kept for each; nothing for what is not that shape.
 */
export function differenceIdsOf(sets: unknown): DifferenceIds {
  const read = check(SETS, sets);
  if (!read.ok) return NO_IDS;
  const taken = new Set<string>();
  const distinct = (ids: readonly string[] | undefined): string[] => {
    const kept: string[] = [];
    for (const id of ids ?? []) {
      if (kept.length >= MAX_DIFFERENCE_BLOCKS) break;
      if (taken.has(id)) continue;
      taken.add(id);
      kept.push(id);
    }
    return kept;
  };
  // The strongest kind first, so an id named under two is drawn once, as the stronger.
  const removed = distinct(read.value.removed);
  const changed = distinct(read.value.changed);
  const added = distinct(read.value.added);
  return { added, changed, removed };
}

/**
 * The preview difference of one board.
 */
export class PreviewDifference {
  #ids: DifferenceIds = NO_IDS;
  #held: ReadonlySet<string> = new Set();
  #plan: DifferencePlan | undefined;
  /**
   * The index's box for each id, in the order added, changed, removed, when the plan was built.
   */
  #sources: (Rect | undefined)[] = [];

  /**
   * Sets the difference, anything that is not three lists of ids clearing it. Answers whether
   * anything changed, so the scene draws again only then.
   */
  set(sets: unknown): boolean {
    const next = differenceIdsOf(sets);
    const same = (["added", "changed", "removed"] as const).every((kind) =>
      next[kind].length === this.#ids[kind].length &&
      next[kind].every((id, position) => id === this.#ids[kind][position])
    );
    if (same) return false;
    this.#ids = next;
    this.#held = new Set([...next.added, ...next.changed, ...next.removed]);
    this.#plan = undefined;
    this.#sources = [];
    return true;
  }

  /**
   * Whether block `id` (null for every block) is one the difference holds, so a frame is asked for
   * when it changes, appears or goes.
   */
  touched(id: string | null): boolean {
    return this.#held.size > 0 && (id === null || this.#held.has(id));
  }

  /**
   * The difference to draw in this frame, none when nothing is held. `boxOf` answers a block's
   * box without making a new one (the spatial index's `rect`), which is how a block that moved is
   * noticed: its box is a different object.
   */
  frame(boxOf: (id: string) => Rect | undefined): { readonly difference?: DifferencePlan } {
    if (this.#held.size === 0) return {};
    const all = [...this.#ids.added, ...this.#ids.changed, ...this.#ids.removed];
    const boxes = all.map((id) => boxOf(id));
    const stale = this.#plan === undefined || boxes.length !== this.#sources.length ||
      boxes.some((box, position) => box !== this.#sources[position]);
    if (stale) {
      this.#sources = boxes;
      this.#plan = planOf(this.#ids, boxes);
    }
    return this.#plan === undefined ? {} : { difference: this.#plan };
  }
}

/**
 * The boxes of each kind, in the order added, changed, removed, leaving out ids with no box.
 */
function planOf(
  ids: DifferenceIds,
  boxes: readonly (Rect | undefined)[],
): DifferencePlan | undefined {
  const drawn = (from: number, count: number): Rect[] =>
    boxes.slice(from, from + count).flatMap((box) => box ?? []);
  const added = drawn(0, ids.added.length);
  const changed = drawn(ids.added.length, ids.changed.length);
  const removed = drawn(ids.added.length + ids.changed.length, ids.removed.length);
  if (added.length + changed.length + removed.length === 0) return undefined;
  return { added, changed, removed };
}
