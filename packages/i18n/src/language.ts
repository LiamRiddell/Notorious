/**
 * @module
 * Languages: which codes the app knows, which way each is written, and how the `language`
 * preference (`auto`, or a code) and the system's languages choose the one shown. A choice that is
 * missing, unknown or not text reads as English and is never an error (docs/features/languages.md).
 */

/**
 * The language every message is written in first; it is always complete.
 */
export const SOURCE_LANGUAGE = "en";

/**
 * The preference value that follows the system's languages.
 */
export const AUTOMATIC = "auto";

/**
 * The way a language is written.
 */
export type Direction = "ltr" | "rtl";

/**
 * A language the app can show.
 */
export interface LanguageEntry {
  /**
   * The BCP 47 code.
   */
  readonly code: string;
  /**
   * The language's name in itself (its autonym), shown in the language list untranslated.
   */
  readonly name: string;
  readonly direction: Direction;
  /**
   * True for a language made to test the layout (accented, longer, mirrored); never offered to
   * a person as a choice.
   */
  readonly pseudo?: boolean;
}

/**
 * The pseudo languages (ADR-0272): the same English, accented and longer to show clipping, and
 * the same again written right to left to show mirroring. `en-XA` and `ar-XB` are the codes
 * Android and Chromium use for the same tests.
 */
export const PSEUDO_LANGUAGES: readonly LanguageEntry[] = Object.freeze([
  { code: "en-XA", name: "English (accented, longer)", direction: "ltr", pseudo: true },
  { code: "ar-XB", name: "English (mirrored)", direction: "rtl", pseudo: true },
]);

/**
 * The languages shipped with the app, English first. Each language added later is one entry
 * here and one catalog file; which ones ship is the owner's decision (docs/open-questions.md).
 */
export const SHIPPED_LANGUAGES: readonly LanguageEntry[] = Object.freeze([
  { code: SOURCE_LANGUAGE, name: "English", direction: "ltr" },
]);

/**
 * Primary language subtags written right to left.
 */
const RIGHT_TO_LEFT: ReadonlySet<string> = new Set([
  "ar",
  "ckb",
  "dv",
  "fa",
  "he",
  "ps",
  "sd",
  "ug",
  "ur",
  "yi",
]);

/**
 * A language tag in the form the app reads: a two or three letter language, then optional script,
 * region and variant subtags, at most 35 characters.
 */
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

/**
 * True when `value` is text in the form of a language tag.
 */
export function isLanguageTag(value: unknown): value is string {
  return typeof value === "string" && value.length <= 35 && LANGUAGE_TAG.test(value);
}

/**
 * The way a language is written, from its primary subtag; a tag that is not one reads left to
 * right.
 */
export function directionOf(code: string): Direction {
  if (!isLanguageTag(code)) return "ltr";
  const lower = code.toLowerCase();
  if (lower === "ar-xb") return "rtl";
  const primary = lower.split("-")[0] ?? "";
  return RIGHT_TO_LEFT.has(primary) ? "rtl" : "ltr";
}

function canonical(code: string, available: readonly string[]): string | undefined {
  const lower = code.toLowerCase();
  return available.find((candidate) => candidate.toLowerCase() === lower);
}

/**
 * The first of the system's languages `available` can show: an exact match, else the same primary
 * language (`en-GB` shows `en`), else nothing.
 */
function followSystem(system: readonly string[], available: readonly string[]): string | undefined {
  for (const tag of system) {
    if (!isLanguageTag(tag)) continue;
    const exact = canonical(tag, available);
    if (exact !== undefined) return exact;
    const primary = tag.split("-")[0] ?? "";
    const near = available.find((candidate) => candidate.toLowerCase() === primary.toLowerCase()) ??
      available.find((candidate) =>
        (candidate.split("-")[0] ?? "").toLowerCase() === primary.toLowerCase()
      );
    if (near !== undefined) return near;
  }
  return undefined;
}

/**
 * The language to show. A missing choice or `auto` follows `system` (the system's languages, best
 * first) among `available`; a code that is available is used; anything else, including a value
 * that is not text, a code no catalog exists for and a look-alike, is English.
 */
export function chooseLanguage(
  choice: unknown,
  system: readonly string[],
  available: readonly string[],
): string {
  if (choice === undefined || choice === null || choice === AUTOMATIC) {
    return followSystem(system, available) ?? SOURCE_LANGUAGE;
  }
  if (typeof choice !== "string") return SOURCE_LANGUAGE;
  return canonical(choice, available) ?? SOURCE_LANGUAGE;
}

/**
 * The system's languages, best first, as the page's `navigator.languages` gives them; an empty
 * list where there is no navigator.
 */
export function systemLanguages(): readonly string[] {
  const host: { readonly navigator?: { readonly languages?: readonly string[] } } = globalThis;
  const languages = host.navigator?.languages;
  return Array.isArray(languages) ? languages.filter(isLanguageTag).slice(0, 12) : [];
}
