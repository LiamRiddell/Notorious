/**
 * @module
 * What the hot apply parts share (ADR-0641, docs/architecture/dev-page.md, Hot apply): the
 * key the reason for a reload is kept under across it, and the hot file the build watcher writes
 * beside the bundle. The hot file is read through a schema: it is a file another process wrote.
 */
import { boolean, check, type Infer, number, object, optional, text } from "@notorious/validation";

/**
 * The session storage key the live client leaves the reason for a reload under, so the page that
 * comes back prints it once in its console.
 */
export const HOT_NOTE_KEY = "notorious.devLive.note";

/**
 * The most characters of that reason the page prints; a longer one is cut.
 */
export const MAX_NOTE_CHARACTERS = 2_000;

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
