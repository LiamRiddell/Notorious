/**
 * @module
 * The ring F6 goes round (design specification 4.19, #1731): the regions on screen in their one
 * order, the step from the one the keyboard is in to the next or the one before, wrapping at the
 * ends, and the memory that gives each region back the part that last held the keyboard. It knows
 * no DOM: a part is whatever the caller keeps (an element), and whether it is still there is the
 * caller's to say, so the ring is the same under a test as in the window.
 */

/**
 * The regions in the order F6 visits them, the way the window draws them: the title bar, the tool
 * rail, who is here, the board, the context toolbar when it shows, the docked panel when one is
 * open, the chat when it shows, the canvas controls and the toast stack when one shows (design
 * specification 4.19). A region that is not on screen is passed over.
 */
export const REGION_ORDER = Object.freeze(
  ["title", "tools", "people", "board", "toolbar", "panel", "chat", "view", "toasts"] as const,
);

/**
 * One region's name.
 */
export type RegionName = (typeof REGION_ORDER)[number];

/**
 * A region on screen and where the keyboard goes in it.
 */
export interface RegionStop<Part> {
  readonly name: string;
  readonly entry: Part;
}

/**
 * The stop F6 goes to from the region named `current` (null: the keyboard is outside every
 * region), `direction` 1 for the next and -1 for the one before, wrapping at the ends. From outside
 * the regions, or from one that is not on screen, it goes to `anchor` (the board) when that is on
 * screen, else to the first stop (the last, going back). Null with no stop.
 */
export function stepRegion<Part>(
  stops: readonly RegionStop<Part>[],
  current: string | null,
  direction: 1 | -1,
  anchor = "board",
): RegionStop<Part> | null {
  if (stops.length === 0) return null;
  const at = stops.findIndex((stop) => stop.name === current);
  const anchored = stops.findIndex((stop) => stop.name === anchor);
  // From outside, the board itself is where it goes; with no board, the first or the last.
  const start = at >= 0 ? at : anchored >= 0 ? anchored - direction : direction === 1 ? -1 : 0;
  return stops[(start + direction + stops.length) % stops.length] ?? null;
}

/**
 * The most regions the memory keeps; there are a handful, so this only bounds a caller that names
 * regions without limit.
 */
export const MAX_REMEMBERED_REGIONS = 32;

/**
 * What each region remembers: the part that last held the keyboard in it. Only a region named in
 * `known` is kept, so a name from outside (a prototype word, a look-alike) is never a key.
 */
export class RegionMemory<Part> {
  readonly #known: ReadonlySet<string>;
  readonly #parts = new Map<string, Part>();

  constructor(known: readonly string[]) {
    this.#known = new Set(known);
  }

  /**
   * Remembers `part` as the last part of `region` to hold the keyboard; a region that is not
   * known is not kept.
   */
  remember(region: string, part: Part): void {
    if (!this.#known.has(region) || this.#parts.size >= MAX_REMEMBERED_REGIONS) return;
    this.#parts.set(region, part);
  }

  /**
   * The part `region` remembers, when `usable` says it still can take the keyboard; one that
   * cannot is forgotten, so the next ask goes to the region's own first stop.
   */
  recall(region: string, usable: (part: Part) => boolean): Part | null {
    const part = this.#parts.get(region);
    if (part === undefined) return null;
    if (usable(part)) return part;
    this.#parts.delete(region);
    return null;
  }

  /**
   * How many regions remember a part.
   */
  get size(): number {
    return this.#parts.size;
  }
}

/**
 * Tells when the keyboard has come into a region, for the words said as it does (design
 * specification 4.19, #1731): the name of a known region the keyboard was not in a moment ago.
 * Moving between parts of one region says nothing, and neither does leaving every region or
 * entering a name that is not known (a prototype word, a look-alike). Leaving every region does
 * not forget the last one: a menu or flyout opened from the rail and closed again, or a dialog,
 * is not a move, so coming back to the same region says nothing and a screen reader hears one
 * name per move and never a stray one.
 */
export class RegionEntry {
  readonly #known: ReadonlySet<string>;
  #current: string | null = null;

  constructor(known: readonly string[]) {
    this.#known = new Set(known);
  }

  /**
   * Hears that the keyboard is in `region` (null: outside every region, which changes nothing);
   * answers the region just entered, or null when there is nothing to say.
   */
  enter(region: string | null): string | null {
    if (region === null || !this.#known.has(region) || region === this.#current) return null;
    this.#current = region;
    return region;
  }
}
