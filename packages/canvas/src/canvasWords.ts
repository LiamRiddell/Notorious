/**
 * @module
 * The few words the canvas draws or names itself (#1838): an untitled block's name, the label
 * field's accessible name and the name of a peer with none. The canvas holds no language: it
 * asks `canvasWords()` for each at the moment it draws, and the app, which owns the string
 * catalog, hands in the functions that read the catalog (`setCanvasWords`). Until it does, the
 * English defaults below stand, so a test or a worker with no catalog still draws words.
 */

/**
 * Each word the canvas draws, as a function that answers it in the language shown now.
 */
export interface CanvasWords {
  /**
   * The name of a block with none: `noun` is the kind's bare noun ("note"), or empty.
   */
  untitled(noun: string): string;
  /**
   * A note's Total as its header's summary: `value` is the worked out Total ("1,240.00").
   */
  total(value: string): string;
  /**
   * The accessible name of the field a line's label is typed into.
   */
  label(): string;
  /**
   * The name shown for a peer with no name.
   */
  someone(): string;
  /**
   * The names of a link card's and a board link's header buttons.
   */
  zoomToCard(): string;
  openBoard(): string;
  openLink(): string;
  viewAs(): string;
  /**
   * What a link card shows as its name when it has no title and no address.
   */
  noAddress(): string;
  /**
   * The name a group's header shows, since a group has no name of its own.
   */
  groupName(): string;
}

/**
 * The English words, used until the app hands in the catalog's.
 */
const ENGLISH: CanvasWords = Object.freeze({
  untitled: (noun: string) => noun === "" ? "Untitled" : `Untitled ${noun}`,
  total: (value: string) => `Total ${value}`,
  label: () => "Label",
  someone: () => "Someone",
  zoomToCard: () => "Zoom to the card",
  openBoard: () => "Open board",
  openLink: () => "Open link",
  viewAs: () => "View as",
  noAddress: () => "No address",
  groupName: () => "Group",
});

let current: CanvasWords = ENGLISH;

/**
 * The words the canvas draws now.
 */
export function canvasWords(): CanvasWords {
  return current;
}

/**
 * Hands in the words of the string catalog; a word left out keeps the English one, and `undefined`
 * puts every word back to English.
 */
export function setCanvasWords(words?: Partial<CanvasWords>): void {
  current = words === undefined ? ENGLISH : Object.freeze({ ...ENGLISH, ...words });
}
