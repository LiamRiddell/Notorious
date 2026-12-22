/**
 * @module
 * What the hot apply parts share (ADR-0641, docs/architecture/dev-feedback.md, Hot apply): the
 * names of the two events the live client dispatches around a swap, the key the reason for a
 * reload is kept under across it, and the hot file the build watcher writes beside the bundle. The
 * hot file is read through a schema: it is a file another process wrote.
 */
import { boolean, check, type Infer, number, object, optional, text } from "@notorious/validation";
import { STYLE_SWAP_AFTER_EVENT, STYLE_SWAP_BEFORE_EVENT } from "./styleSwapEvents.ts";

/**
 * Dispatched on the window just before a patched component is swapped in; the page still shows the
 * old look. It is the pair the style swap dispatches (Live morph), so the element a thread follows
 * moves from its old look to its new one for a component change as it does for a style change.
 */
export const HOT_SWAP_BEFORE_EVENT = STYLE_SWAP_BEFORE_EVENT;

/**
 * Dispatched on the window just after the swap and React's re-render ran; the page shows the new
 * look.
 */
export const HOT_SWAP_AFTER_EVENT = STYLE_SWAP_AFTER_EVENT;

/**
 * Dispatched on the window with the plain words of what hot apply did: `detail` is
 * `{ state: "applied" | "reloading", message }`.
 */
export const HOT_NOTE_EVENT = "notorious-dev:hot-note";

/**
 * The session storage key the live client leaves the reason for a reload under, so the overlay
 * says it once the page is back.
 */
export const HOT_NOTE_KEY = "notorious.devLive.note";

/**
 * The hot file's name, in the generated folder beside the bundle.
 */
export const HOT_FILE = "page.hot.json";

/**
 * The most characters of a patch's code.
 */
export const MAX_PATCH_CHARACTERS = 2_000_000;

/**
 * One entry of the hot file: a patch to apply, or the plain reason none could be made. `covers`
 * says the page's next build holds nothing the patch does not, so the tab need not reload for it.
 */
export const hotEntrySchema = object({
  version: number({ min: 1, max: 1, whole: true }),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  covers: boolean(),
  file: optional(text({ max: 300 })),
  code: optional(text({ max: MAX_PATCH_CHARACTERS })),
  message: optional(text({ max: 400 })),
});

/**
 * One entry of the hot file.
 */
export type HotEntry = Infer<typeof hotEntrySchema>;

/**
 * Reads the text of a hot file: the entry, or null when it is not one (half written, edited by
 * hand, or from another version).
 */
export function readHotEntry(source: string): HotEntry | null {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    // Half a file reads as no entry; anything but a syntax error is not expected here.
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
  const result = check(hotEntrySchema, value, "hot");
  return result.ok ? result.value : null;
}
