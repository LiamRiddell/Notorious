/**
 * @module
 * Where the app gets the English messages of the screens that are rarely open (ADR-0275). They are
 * not in the page's first script: the second script (ADR-0167) carries them, and a screen asks for
 * its slice when it opens. Which source answers is decided when the page is bundled, as it is for
 * CodeMirror: `lazySource.ts` is a plain import for tests and Storybook, where every slice is in
 * hand from the start, and the page's bundle replaces it with `scriptedLazySource.ts`.
 *
 * ```mermaid
 * flowchart LR
 *   SCREEN["a screen opens"] -->|"WithMessages(slice)"| LANG["language.ts"]
 *   LANG --> NOW{"translator.provided(slice)"}
 *   NOW -->|"yes"| DRAW
 *   NOW -->|"not yet"| LOAD["source.load: the second script"]
 *   LOAD --> PROVIDE
 *   PROVIDE --> DRAW["screens draw again with the words"]
 * ```
 */
import { MAX_MESSAGES, MESSAGE_ID } from "@notorious/i18n";
import { check, dictionary, text, unknownValue } from "@notorious/validation";
import type { SliceName } from "./lazy.ts";

/**
 * The form of a slice's name.
 */
const SLICE_NAME = /^[a-z][A-Za-z0-9]*$/;

/**
 * The messages of one slice, by id.
 */
export type SliceMessages = Readonly<Record<string, string>>;

/**
 * Where slices come from: `inHand` answers those already in memory (all of them in tests and
 * Storybook, none before the page's second script has loaded), `load` brings one in. A load
 * rejects with an Error that says why, and is tried again by the next call. `plugins` answers the
 * plugins' own words in memory, by plugin (ADR-0401): those the second script carried once it has
 * loaded, and none in tests and Storybook, where the composition hands them in itself.
 */
export interface LazyMessageSource {
  inHand(): Readonly<Record<string, SliceMessages>>;
  load(name: SliceName): Promise<SliceMessages>;
  plugins(): Readonly<Record<string, SliceMessages>>;
}

/**
 * The most slices the second script may hand back, and the most characters in one message.
 */
const MAX_SLICES = 200;
const MAX_TEXT = 4000;

const SLICE = dictionary(text({ max: MAX_TEXT }), { max: MAX_MESSAGES, names: MESSAGE_ID });
const SLICES = dictionary(unknownValue(), { max: MAX_SLICES, names: SLICE_NAME });

/**
 * Reads the slices a script handed back: an object of objects of text, with names and ids of the
 * forms the app uses and none that every object inherits. A slice that does not read is left out
 * whole, so a damaged one is absent and its screen shows ids. Anything else yields none.
 */
export function readSlices(value: unknown): Readonly<Record<string, SliceMessages>> {
  const outer = check(SLICES, value, "messages");
  const kept = new Map<string, SliceMessages>();
  if (outer.ok) {
    for (const [name, messages] of Object.entries(outer.value)) {
      const slice = check(SLICE, messages, name);
      if (slice.ok) kept.set(name, Object.freeze(slice.value));
    }
  }
  return Object.freeze(Object.fromEntries(kept));
}
