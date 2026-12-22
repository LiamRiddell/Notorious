/**
 * @module
 * The widths of a typeface's characters on the page (#106), for fitting text (textFit.ts): each
 * character measured once on a 2D canvas and kept, so a fit sums widths rather than measuring
 * lines. The kit's cards and Pixi measure through the same object, so both fit alike.
 *
 * A canvas measures in whatever face is loaded, and a web font loads only once something asks
 * for it, so a measure first asks the page to load its typeface and, once it has (or any font
 * finishes loading), is made again and everything that fitted text hears of it
 * (`onFontsChanged`), so no text stays fitted with a fallback font's widths (#613).
 */
import { fallbackWhenExpected, ignoreExpected, NotoriousError } from "@notorious/validation/errors";
import { averageWidth, type CharacterWidth } from "./textFit.ts";

/**
 * The measures of each typeface's characters, measured once each on a 2D canvas at 100 and kept;
 * the average character where there is no canvas (a test, a worker). Made again whenever a font
 * finishes loading, so no width of a fallback font outlives it.
 */
const MEASURES = new Map<string, CharacterWidth>();

/**
 * The most widths one typeface keeps, characters by size and weight: past it, a character is
 * measured each time.
 */
const MAX_KEPT_WIDTHS = 32_768;

/**
 * Whether the page's fonts are watched, so the measures are made again once one loads.
 */
let watching = false;

/**
 * The fonts asked to load, by their CSS font, each asked once, so a face that never loads is
 * never asked for again and again.
 */
const REQUESTED = new Set<string>();

/**
 * How many times the fonts changed, and who hears of it.
 */
let version = 0;
const LISTENERS = new Set<() => void>();

/**
 * How many times the fonts the text is measured in have changed since the page started: text
 * fitted at an older version may have been fitted with a fallback's widths.
 */
export function fontsVersion(): number {
  return version;
}

/**
 * Calls `listener` whenever the fonts text is measured in change; answers the function that
 * stops it.
 */
export function onFontsChanged(listener: () => void): () => void {
  LISTENERS.add(listener);
  return () => {
    LISTENERS.delete(listener);
  };
}

/**
 * Says the fonts changed: every measure is made again, and everyone listening hears of it. A
 * listener that throws is passed over, so one broken card never keeps the others stale.
 */
export function fontsChanged(): void {
  MEASURES.clear();
  version++;
  for (const listener of [...LISTENERS]) {
    try {
      listener();
    } catch (error) {
      // The other listeners still hear of it, and the failure goes to the page's watchdog.
      reportError(error);
    }
  }
}

/**
 * The page's font set, or null where there is none (a test, a worker).
 */
function fontSet(): FontFaceSet | null {
  if (typeof document === "undefined") return null;
  const fonts: unknown = Reflect.get(document, "fonts");
  return typeof fonts === "object" && fonts !== null ? document.fonts : null;
}

/**
 * Asks the page to load the faces of `fonts` (CSS fonts) not loaded yet, once each; when they
 * have, the fonts changed.
 */
function loadFaces(fonts: readonly string[]): void {
  const set = fontSet();
  if (set === null) return;
  // Each font is asked for once: `check` answers true for a face never loaded in some browsers,
  // so it cannot say what is missing.
  const missing = fonts.filter((font) => !REQUESTED.has(font));
  if (missing.length === 0) return;
  for (const font of missing) REQUESTED.add(font);
  // A face found loaded already changes nothing; one that loads now changes every width.
  const unloaded = new Set([...set].filter((face) => face.status !== "loaded"));
  Promise.all(missing.map((font) => set.load(font))).then(
    (faces) => {
      if (faces.some((loaded) => loaded.some((face) => unloaded.has(face)))) fontsChanged();
    },
    // A face that fails to load (the font set refuses it with a DOMException) leaves the
    // fallback's widths, which the text is drawn in too.
    (error) => ignoreExpected(error, DOMException),
  );
}

/**
 * The most characters of one text asked of the font set, so a long text costs one short check.
 */
const MAX_LOADED_TEXT = 2_000;

/**
 * Who is told that a typeface is wanted, so a face the page does not carry can be brought in: the
 * block faces arrive from the core on first need (ADR-0263). A listener answers a promise that
 * settles once the faces it brings are in the font set.
 */
const DEMAND_LISTENERS = new Set<(family: string, text: string) => Promise<void> | void>();

/**
 * The typefaces already demanded for their default (Latin) text, each once however often their
 * widths are made again.
 */
const DEMANDED = new Set<string>();

/**
 * The most typefaces remembered as demanded.
 */
const MAX_DEMANDED = 1_000;

/**
 * Calls `listener` with a CSS font family list and the text wanted in it (empty for the typeface's
 * everyday Latin text) whenever the canvas is about to measure or draw in it; answers the function
 * that stops it. A listener that throws or rejects is passed over.
 */
export function onFontDemand(
  listener: (family: string, text: string) => Promise<void> | void,
): () => void {
  DEMAND_LISTENERS.add(listener);
  return () => {
    DEMAND_LISTENERS.delete(listener);
  };
}

/**
 * Tells the listeners that `family` is wanted for `text` and answers once the faces they bring in
 * are in the font set. Nothing listening answers at once. A face that cannot be brought in is
 * passed over: the fallback draws, as it does while a face loads.
 */
export async function demandFonts(family: string, text: string): Promise<void> {
  const answers: Promise<unknown>[] = [];
  for (const listener of [...DEMAND_LISTENERS]) {
    try {
      // A face the core could not hand over is refused with a typed error, and passed over.
      answers.push(
        Promise.resolve(listener(family, text.slice(0, MAX_LOADED_TEXT))).catch((error) =>
          fallbackWhenExpected(error, undefined, NotoriousError)
        ),
      );
    } catch (error) {
      // The other listeners still hear of it, and the failure goes to the page's watchdog.
      reportError(error);
    }
  }
  await Promise.all(answers);
}

/**
 * Waits until the page's faces cover `text` in each typeface of `uses` (CSS font family lists):
 * the Latin or Cyrillic file a text needs is read only when asked for it with that text (#125).
 * An image export waits here before it paints, so it is drawn in the bundled faces and not the
 * fallback; the page's own fonts are all it needs, so nothing is added to the image file. A face
 * that cannot load is passed over and the fallback is painted, and a page with no font set
 * (a test, a worker) answers at once.
 */
export async function loadFontsForText(
  uses: readonly { readonly family: string; readonly text: string }[],
): Promise<void> {
  const set = fontSet();
  if (set === null) return;
  const wanted = new Map<string, string>();
  for (const { family, text } of uses) {
    if (text === "") continue;
    wanted.set(family, (wanted.get(family) ?? "").concat(text).slice(0, MAX_LOADED_TEXT));
  }
  // The faces the core hands over are brought in first, so the loads below find them.
  await Promise.all([...wanted].map(([family, text]) => demandFonts(family, text)));
  const loads: Promise<unknown>[] = [];
  for (const [family, text] of wanted) {
    for (const weight of ["", "600 "]) {
      loads.push(
        set.load(`${weight}16px ${family}`, text).catch((error) =>
          fallbackWhenExpected(error, [], DOMException)
        ),
      );
    }
  }
  await Promise.all(loads);
}

/**
 * The first UTF-16 code unit past Latin-1: from Latin Extended-A (U+0100) on, a character is in a
 * part of a face the page reads from a file only when text needs it (#125, ADR-0415): the canvas
 * face's Latin, Greek and Cyrillic extensions, the block faces' Cyrillic, the script faces and the
 * CJK faces.
 */
const FIRST_SCRIPT_CODE = 0x0100;

/**
 * The Cyrillic blocks (U+0400 to U+052F): their characters are asked for once per typeface, as the
 * block faces' Cyrillic files hold them. Every other character past Latin-1 sits in a slice that
 * may have been refused and be asked for again later (ADR-0261, ADR-0415), so it is always passed
 * on; the listeners know what is loaded.
 */
const FIRST_ASKED_ONCE_CODE = 0x0400;
const LAST_ASKED_ONCE_CODE = 0x052f;

/**
 * Who hears of text in scripts past Latin that a face may be needed for (`onScriptText`).
 */
const SCRIPT_LISTENERS = new Set<(text: string) => void>();

/**
 * The text wanted per typeface since the last flush, and the (typeface, character) pairs already
 * asked for, so each is asked once however often the widths are measured again.
 */
const WANTED = new Map<string, string>();
const ASKED = new Set<string>();

/**
 * The most (typeface, character) pairs remembered as asked for.
 */
const MAX_ASKED = 50_000;

/**
 * Whether a flush of the wanted text is already queued.
 */
let flushQueued = false;

/**
 * Calls `listener` with text in a script past Latin as it is first measured or warmed, so a face
 * that arrives lazily (the CJK faces, ADR-0261) can be fetched for it; answers the function that
 * stops it. A listener that throws is passed over.
 */
export function onScriptText(listener: (text: string) => void): () => void {
  SCRIPT_LISTENERS.add(listener);
  return () => {
    SCRIPT_LISTENERS.delete(listener);
  };
}

/**
 * Notes that `text` is wanted in `family`; the faces covering it are asked for together in a
 * microtask, before the next frame can draw, and the listeners hear of it once.
 */
function wantScriptText(family: string, text: string): void {
  let fresh = "";
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code < FIRST_SCRIPT_CODE) continue;
    // A slice may have been refused and be asked for again later, so only Cyrillic is asked once.
    if (code >= FIRST_ASKED_ONCE_CODE && code <= LAST_ASKED_ONCE_CODE) {
      const key = `${family}\0${character}`;
      if (ASKED.has(key)) continue;
      if (ASKED.size >= MAX_ASKED) ASKED.clear();
      ASKED.add(key);
    }
    fresh += character;
  }
  if (fresh === "") return;
  WANTED.set(family, (WANTED.get(family) ?? "").concat(fresh).slice(0, MAX_LOADED_TEXT));
  if (flushQueued) return;
  flushQueued = true;
  queueMicrotask(flushWantedText);
}

/**
 * Asks the font set for the wanted text's faces and tells the listeners. A face that loads makes
 * the page's `loadingdone`, which fits the text again once (`watchFonts`).
 */
function flushWantedText(): void {
  flushQueued = false;
  const wanted = [...WANTED];
  WANTED.clear();
  const set = fontSet();
  for (const [family, text] of wanted) {
    // The face's file may be one the core hands over; the page redraws once when it arrives.
    void demandFonts(family, text);
    if (set !== null) {
      for (const weight of ["", "600 "]) {
        set.load(`${weight}16px ${family}`, text).catch((error) =>
          fallbackWhenExpected(error, [], DOMException)
        );
      }
    }
    // Each typeface's text apart, so a script chosen for one text is not chosen for another's.
    for (const listener of [...SCRIPT_LISTENERS]) {
      try {
        listener(text);
      } catch (error) {
        // The other listeners still hear of it, and the failure goes to the page's watchdog.
        reportError(error);
      }
    }
  }
}

/**
 * Starts loading the faces that cover the text of `uses` (CSS font family lists) beyond Latin,
 * without waiting, so a script's file is decoded before the first draw that needs it and not
 * after it (#125). A board that opens with Cyrillic text asks for its faces as the blocks arrive;
 * text typed later is asked for when it is first measured.
 */
export function warmFontsForText(
  uses: readonly { readonly family: string; readonly text: string }[],
): void {
  for (const { family, text } of uses) wantScriptText(family, text);
}

/**
 * The size characters are measured at for a size that is not one, so a width keeps its
 * fractions.
 */
const MEASURED_AT = 100;

/**
 * A 2D context to measure with, or null where there is none (a test, a worker with no canvas).
 * Asking for one starts watching the page's fonts, so a measure made in a face that has not loaded
 * yet (a note's font box, a text block's ink ascent) is made again when it does, whether or not a
 * fitted text was measured first (#1838).
 */
export function measuringContext():
  | OffscreenCanvasRenderingContext2D
  | CanvasRenderingContext2D
  | null {
  watchFonts();
  try {
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(1, 1).getContext("2d");
    if (typeof document !== "undefined") return document.createElement("canvas").getContext("2d");
  } catch (error) {
    // A canvas the page may not make (a DOMException, or a TypeError where the API is missing)
    // measures nothing; the average stands in.
    ignoreExpected(error, DOMException, TypeError);
  }
  return null;
}

/**
 * The measure of characters in the typeface `family` (a CSS font family list), the same object
 * every time until a font loads, so the fits made with it are found again.
 */
export function fontWidths(family: string): CharacterWidth {
  const known = MEASURES.get(family);
  if (known !== undefined) return known;
  watchFonts();
  const context = measuringContext();
  if (context === null) {
    MEASURES.set(family, averageWidth);
    return averageWidth;
  }
  if (!DEMANDED.has(family)) {
    if (DEMANDED.size >= MAX_DEMANDED) DEMANDED.clear();
    DEMANDED.add(family);
    void demandFonts(family, "");
  }
  loadFaces([`${MEASURED_AT}px ${family}`, `600 ${MEASURED_AT}px ${family}`]);
  // Kept by size and weight: an optical size axis makes letters wider at small sizes (#613).
  const widths = new Map<string, number>();
  let set = "";
  const measure: CharacterWidth = (character, heavy, size) => {
    const at = Number.isFinite(size) && size > 0 ? size : MEASURED_AT;
    const key = `${at}${heavy ? "b" : "r"}${character}`;
    const kept = widths.get(key);
    if (kept !== undefined) return kept;
    const font = `${heavy ? "600 " : ""}${at}px ${family}`;
    if (set !== font) {
      context.font = font;
      set = font;
    }
    // A character past Latin may sit in a face not loaded yet: ask for it as it is first seen.
    if (character.charCodeAt(0) >= FIRST_SCRIPT_CODE) wantScriptText(family, character);
    const width = context.measureText(character).width / at;
    if (widths.size < MAX_KEPT_WIDTHS) widths.set(key, width);
    return width;
  };
  MEASURES.set(family, measure);
  return measure;
}

/**
 * Says the fonts changed once any of the page's fonts finish loading, so widths are taken again
 * in the font that loaded and text fitted before is fitted again.
 */
function watchFonts(): void {
  if (watching) return;
  const set = fontSet();
  if (set === null) return;
  watching = true;
  set.addEventListener("loadingdone", () => fontsChanged());
}
