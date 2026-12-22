/**
 * @module
 * The faces canvas text is drawn in (ADR-0415): Noto Sans for what people write and Noto Sans
 * Mono for Solve lines and code, each in every subset Fontsource publishes for it, and one Noto
 * Sans face for each script those two do not cover (Arabic, Hebrew, the Indic scripts, Thai and
 * the rest). They reach the page as the CJK faces do (ADR-0261): slices listed in the one manifest
 * with their characters, size and SHA-256, handed over through the bound function `notoriousFont`
 * and checked against the manifest whose hash the page's head names. Latin, Cyrillic and Greek of
 * the two canvas faces are asked for as the page starts (`FIRST_LOAD_SLICES`); everything else is
 * asked for the first time text holds a character of it.
 *
 * This module holds the names: the scripts, the CSS family each slice is registered under, and
 * which script a character belongs to. The CJK scripts keep their own rules (`cjkFonts.ts`),
 * because the same Han character is drawn differently in each.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["A character the canvas measures"] --> WHICH{"scriptOfCodePoint"}
 *   WHICH -->|"Latin, Cyrillic, Greek and their extensions"| CANVAS["canvas or canvasmono slices"]
 *   WHICH -->|"Arabic, Devanagari, Thai and the rest"| SCRIPT["that script's slice"]
 *   WHICH -->|"Han, kana, Hangul"| CJK["a CJK slice (cjkFonts.ts)"]
 * ```
 */

/**
 * The manifest's name for the slices of Noto Sans, the face canvas text takes where a block names
 * none.
 */
export const CANVAS_SCRIPT = "canvas";

/**
 * The manifest's name for the slices of Noto Sans Mono, the face Solve lines and code take where a
 * block names none.
 */
export const CANVAS_MONO_SCRIPT = "canvasmono";

/**
 * The CSS family of the canvas face.
 */
export const CANVAS_FAMILY = "Noto Sans";

/**
 * The CSS family of the canvas mono face.
 */
export const CANVAS_MONO_FAMILY = "Noto Sans Mono";

/**
 * The scripts that have a Noto Sans face of their own, each with its CSS family and the Unicode
 * blocks whose characters it draws. A character of one of these blocks asks for that script's
 * slice; every other character is the canvas face's or a CJK face's. The order is the order the
 * families are tried in a font stack, which matters only for the few marks two scripts share.
 */
export const SCRIPT_FACES = Object.freeze(
  [
    face("arabic", "Noto Sans Arabic", [
      [0x0600, 0x06ff],
      [0x0750, 0x077f],
      [0x0870, 0x08ff],
      [0xfb50, 0xfdff],
      [0xfe70, 0xfeff],
      [0x1ee00, 0x1eeff],
    ]),
    face("hebrew", "Noto Sans Hebrew", [[0x0590, 0x05ff], [0xfb1d, 0xfb4f]]),
    face("devanagari", "Noto Sans Devanagari", [[0x0900, 0x097f], [0xa8e0, 0xa8ff]]),
    face("bengali", "Noto Sans Bengali", [[0x0980, 0x09ff]]),
    face("gurmukhi", "Noto Sans Gurmukhi", [[0x0a00, 0x0a7f]]),
    face("gujarati", "Noto Sans Gujarati", [[0x0a80, 0x0aff]]),
    face("oriya", "Noto Sans Oriya", [[0x0b00, 0x0b7f]]),
    face("tamil", "Noto Sans Tamil", [[0x0b80, 0x0bff], [0x11fc0, 0x11fff]]),
    face("telugu", "Noto Sans Telugu", [[0x0c00, 0x0c7f]]),
    face("kannada", "Noto Sans Kannada", [[0x0c80, 0x0cff]]),
    face("malayalam", "Noto Sans Malayalam", [[0x0d00, 0x0d7f]]),
    face("sinhala", "Noto Sans Sinhala", [[0x0d80, 0x0dff], [0x111e0, 0x111ff]]),
    face("thai", "Noto Sans Thai", [[0x0e00, 0x0e7f]]),
    face("lao", "Noto Sans Lao", [[0x0e80, 0x0eff]]),
    face("myanmar", "Noto Sans Myanmar", [[0x1000, 0x109f], [0xa9e0, 0xa9ff], [0xaa60, 0xaa7f]]),
    face("georgian", "Noto Sans Georgian", [[0x10a0, 0x10ff], [0x1c90, 0x1cbf], [0x2d00, 0x2d2f]]),
    face("ethiopic", "Noto Sans Ethiopic", [
      [0x1200, 0x139f],
      [0x2d80, 0x2ddf],
      [0xab00, 0xab2f],
      [0x1e7e0, 0x1e7ff],
    ]),
    face("khmer", "Noto Sans Khmer", [[0x1780, 0x17ff], [0x19e0, 0x19ff]]),
    face("armenian", "Noto Sans Armenian", [[0x0530, 0x058f], [0xfb13, 0xfb17]]),
  ] as const,
);

/**
 * One script that has a face of its own.
 */
export interface ScriptFace {
  /**
   * The manifest's name for the script, which is also its folder: lower-case letters only.
   */
  readonly id: string;
  /**
   * The CSS family its slices are registered under.
   */
  readonly family: string;
  /**
   * The Unicode blocks it draws, as first and last code points.
   */
  readonly blocks: readonly (readonly [number, number])[];
}

/**
 * Builds one script's entry.
 */
function face<const Id extends string>(
  id: Id,
  family: string,
  blocks: readonly (readonly [number, number])[],
): ScriptFace & { readonly id: Id } {
  return Object.freeze({ id, family, blocks: Object.freeze([...blocks]) });
}

/**
 * One script face's id.
 */
export type ScriptFaceId = (typeof SCRIPT_FACES)[number]["id"];

/**
 * The ids of the script faces, in stack order.
 */
export const SCRIPT_FACE_IDS: readonly ScriptFaceId[] = Object.freeze(
  SCRIPT_FACES.map((script) => script.id),
);

/**
 * The script faces' families as a CSS font family list, in the order they are tried. A family
 * holds nothing until the page is handed one of its slices, so naming it costs nothing.
 */
export const SCRIPT_FALLBACK_STACK: string = SCRIPT_FACES.map((script) => `"${script.family}"`)
  .join(", ");

/**
 * The slices asked for as the page starts, before any text needs them: Latin, Cyrillic and Greek
 * of the canvas face and the canvas mono face, so the text people write most is drawn in them
 * from a board's first frame. Their numbers are fixed by the build (`tools/scriptFonts.ts`).
 */
export const FIRST_LOAD_SLICES: readonly string[] = Object.freeze([
  `${CANVAS_SCRIPT}-000`,
  `${CANVAS_SCRIPT}-001`,
  `${CANVAS_SCRIPT}-002`,
  `${CANVAS_MONO_SCRIPT}-000`,
  `${CANVAS_MONO_SCRIPT}-001`,
  `${CANVAS_MONO_SCRIPT}-002`,
]);

/**
 * The first code point a script face holds: everything below it is Latin, Greek, Cyrillic or a
 * mark the canvas face draws.
 */
const FIRST_SCRIPT_FACE_CODE = 0x0530;

/**
 * The script a character belongs to, or undefined where it is not one with a face of its own (a
 * Latin, Greek or Cyrillic character, a CJK one, a symbol). A non-number is no character.
 */
export function scriptOfCodePoint(code: number): ScriptFaceId | undefined {
  if (!Number.isInteger(code) || code < FIRST_SCRIPT_FACE_CODE) return undefined;
  for (const script of SCRIPT_FACES) {
    if (script.blocks.some(([first, last]) => code >= first && code <= last)) return script.id;
  }
  return undefined;
}

/**
 * The characters of `text` that each script face draws, by script, each script once, in the
 * order the text first needs it. The text is read to its first 4,000 characters.
 */
export function scriptFaceText(text: string): ReadonlyMap<ScriptFaceId, string> {
  const found = new Map<ScriptFaceId, string>();
  for (const character of text.slice(0, 4_000)) {
    const script = scriptOfCodePoint(character.codePointAt(0) ?? 0);
    if (script !== undefined) found.set(script, (found.get(script) ?? "") + character);
  }
  return found;
}

/**
 * The CSS family a script face's slices are registered under, or undefined for an id that is not
 * one of them.
 */
export function scriptFaceFamily(id: unknown): string | undefined {
  return SCRIPT_FACES.find((script) => script.id === id)?.family;
}
