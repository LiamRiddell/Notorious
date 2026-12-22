/**
 * @module
 * Whether an element on the page is really the one a thread was made on. A stored selector is a
 * structural pointer (ADR-0562): after the page moves to another view, a loose one such as
 * `div > button[data-slot="button"]` selects an unrelated button that sits in the same place, and a
 * pin must not follow it. An element is confirmed by what the thread stored about it: its words
 * and accessible name, and it is refused when the place it was written (`data-nv-src`) or the
 * component that draws it says otherwise. Where nothing confirms, the answer is no, and the pin shows the saved box as a missing element
 * instead of sitting on a stranger.
 *
 * This file is pure: the facts are plain values, so every rule is tested without a page.
 */
import { sameWords } from "./placement.ts";

/**
 * Where an element was written in the source.
 */
export interface AnchorSource {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

/**
 * What identifies an element, from the thread's capture or read from a live element.
 */
export interface AnchorFacts {
  readonly tag: string;
  /**
   * The accessible name (`aria-label`, `alt`, `title`), empty when the element has none.
   */
  readonly name: string;
  /**
   * The words the element shows, empty when it shows none.
   */
  readonly words: string;
  readonly component?: string;
  readonly source?: AnchorSource;
}

/**
 * True when the two sides say they are different things: another file, or another component.
 * A side that says nothing contradicts nothing.
 */
function contradicts(stored: AnchorFacts, found: AnchorFacts): boolean {
  if (stored.source !== undefined && found.source !== undefined) {
    if (stored.source.file !== found.source.file) return true;
  }
  return stored.component !== undefined && found.component !== undefined &&
    stored.component !== found.component;
}

/**
 * True when the words or the name of the two sides agree. An empty side never agrees, so an
 * element with no words cannot be taken for another one with none.
 */
function sameLabel(stored: AnchorFacts, found: AnchorFacts): boolean {
  const storedLabel = stored.name !== "" ? stored.name : stored.words;
  const foundLabel = found.name !== "" ? found.name : found.words;
  return sameWords(stored.name, found.name) || sameWords(stored.words, found.words) ||
    sameWords(storedLabel, foundLabel);
}

/**
 * Whether `found` is the element `stored` describes. It is when the tag agrees, nothing the two
 * sides say contradicts, and then one proof holds: the same words or accessible name, or, when the
 * selector ends in a handle only one element has (an id or a test id, `byHandle`), the selector
 * itself.
 *
 * The place in the source is never a proof on its own. It names the JSX element, not the instance:
 * every kit button is written at the same line of the button component, so the Back button and the
 * Get started button carry the same place. It only contradicts: an element written in another file
 * is another element.
 */
export function confirmsAnchor(
  stored: AnchorFacts,
  found: AnchorFacts,
  byHandle = false,
): boolean {
  if (stored.tag.toLowerCase() !== found.tag.toLowerCase()) return false;
  if (contradicts(stored, found)) return false;
  return byHandle || sameLabel(stored, found);
}
