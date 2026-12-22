/**
 * @module
 * The blocks highlighted while a connector drag crosses them (#519): the ids the scene was last
 * given, read safely, and the boxes to draw them in. Held apart from the scene so the reading and
 * the caching are tested on their own. The boxes are rebuilt only when the ids change or a block's
 * box in the index is a different object than it was, so a frame in which nothing changed
 * allocates nothing, and an empty list shares one frozen empty array.
 */
import { check, list, text } from "@notorious/validation";
import type { Rect } from "./camera.ts";
import { MAX_CROSSED_BLOCKS } from "./connectorCrossings.ts";

/**
 * The most ids read from one list. A longer list is refused whole and clears the highlight,
 * whatever it held, rather than being cut to a part nobody chose.
 */
export const MAX_CROSSED_IDS_READ = 4096;

/**
 * The longest id read, in characters.
 */
export const MAX_CROSSED_ID_LENGTH = 512;

const IDS = list(text({ min: 1, max: MAX_CROSSED_ID_LENGTH }), { max: MAX_CROSSED_IDS_READ });

/**
 * What is shared by every empty highlight.
 */
const NO_BOXES: readonly Rect[] = Object.freeze([]);

/**
 * The ids a list holds that are fit to highlight: the first MAX_CROSSED_BLOCKS distinct ones
 * when it reads as a list of ids, and none when it does not.
 */
export function crossedIdsOf(ids: unknown): string[] {
  const read = check(IDS, ids);
  if (!read.ok) return [];
  const distinct = new Set<string>();
  for (const id of read.value) {
    if (distinct.size >= MAX_CROSSED_BLOCKS) break;
    distinct.add(id);
  }
  return [...distinct];
}

/**
 * The highlight of the blocks a connector drag crosses.
 */
export class CrossedHighlight {
  #ids: string[] = [];
  #boxes: readonly Rect[] = NO_BOXES;
  /**
   * The index's box for each id when `#boxes` was built, to see whether one has moved.
   */
  #sources: (Rect | undefined)[] = [];

  /**
   * The ids highlighted now.
   */
  get ids(): readonly string[] {
    return this.#ids;
  }

  /**
   * Sets the ids to highlight, an empty list (or anything that is not a list of ids) clearing
   * them. Answers whether anything changed, so the scene draws again only then.
   */
  set(ids: unknown): boolean {
    const next = crossedIdsOf(ids);
    const same = next.length === this.#ids.length &&
      next.every((id, position) => id === this.#ids[position]);
    if (same) return false;
    this.#ids = next;
    this.#boxes = NO_BOXES;
    this.#sources = [];
    return true;
  }

  /**
   * The boxes to draw, one for each highlighted block that has one. `boxOf` answers a block's
   * box without making a new one (the spatial index's `rect`), which is how a block that moved is
   * noticed: its box is a different object. Nothing is allocated unless an id or a box changed.
   */
  boxes(boxOf: (id: string) => Rect | undefined): readonly Rect[] {
    if (this.#ids.length === 0) return NO_BOXES;
    let stale = this.#sources.length !== this.#ids.length;
    for (let position = 0; !stale && position < this.#ids.length; position++) {
      const id = this.#ids[position];
      stale = id === undefined || boxOf(id) !== this.#sources[position];
    }
    if (!stale) return this.#boxes;

    this.#sources = this.#ids.map((id) => boxOf(id));
    this.#boxes = this.#sources.flatMap((box) => box ?? []);
    return this.#boxes;
  }
}
