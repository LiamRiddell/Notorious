/**
 * @module
 * Characters that draw nothing, shown in an editor (#204, ADR-0121): zero-width characters,
 * direction marks, overrides and isolates, and control characters are kept in the text but drawn
 * as a small dot named in its tooltip, so a look-alike name built with them, or a line reversed by
 * a right-to-left override, shows what it is while it is edited. A zero-width joiner inside an
 * emoji sequence (a family, a flag with a sign) and a joiner or non-joiner between the letters of a
 * script that joins them (Arabic, Persian, the Indic scripts) are left as they are, since there
 * they are part of how the text is written.
 */
import type { Extension } from "@codemirror/state";
import { highlightSpecialChars } from "@codemirror/view";

/**
 * Letters of the scripts whose writing uses the zero-width joiner and non-joiner, and the
 * combining marks that follow them.
 */
const JOINING = "[\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Nko}\\p{Script=Mongolian}" +
  "\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Gurmukhi}\\p{Script=Gujarati}" +
  "\\p{Script=Oriya}\\p{Script=Tamil}\\p{Script=Telugu}\\p{Script=Kannada}" +
  "\\p{Script=Malayalam}\\p{Script=Sinhala}\\p{M}]";

/**
 * What ends an emoji before a joiner in a sequence: a pictograph, a skin tone or the emoji form.
 */
const EMOJI_END = "[\\p{Extended_Pictographic}\\u{1F3FB}-\\u{1F3FF}\\uFE0F]";

/**
 * Every character an editor draws as a marker: the C0 and C1 controls but a tab and a line feed,
 * the soft hyphen, the Arabic letter mark, zero-width spaces and marks, the line and paragraph
 * separators, the direction embeddings, overrides and isolates, the word joiner and the invisible
 * operators, the byte order mark and the interlinear annotation characters; a joiner or a
 * non-joiner only where it is not part of how its text is written.
 */
export const HIDDEN_CHARACTERS = new RegExp(
  [
    "[\\u0000-\\u0008\\u000B-\\u001F\\u007F-\\u009F\\u00AD\\u061C\\u180E\\u200B\\u200E\\u200F",
    "\\u2028\\u2029\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF\\uFFF9-\\uFFFC]",
    `|\\u200C(?!(?<=${JOINING}\\u200C)${JOINING})`,
    `|\\u200D(?!(?<=${EMOJI_END}\\u200D)\\p{Extended_Pictographic}`,
    `|(?<=${JOINING}\\u200D)${JOINING})`,
  ].join(""),
  "gu",
);

/**
 * The names of the hidden characters an editor shows, by code point.
 */
const NAMES: ReadonlyMap<number, string> = new Map([
  [0x00AD, "soft hyphen"],
  [0x061C, "Arabic letter mark"],
  [0x180E, "Mongolian vowel separator"],
  [0x200B, "zero width space"],
  [0x200C, "zero width non-joiner"],
  [0x200D, "zero width joiner"],
  [0x200E, "left-to-right mark"],
  [0x200F, "right-to-left mark"],
  [0x2028, "line separator"],
  [0x2029, "paragraph separator"],
  [0x202A, "left-to-right embedding"],
  [0x202B, "right-to-left embedding"],
  [0x202C, "pop directional formatting"],
  [0x202D, "left-to-right override"],
  [0x202E, "right-to-left override"],
  [0x2060, "word joiner"],
  [0x2066, "left-to-right isolate"],
  [0x2067, "right-to-left isolate"],
  [0x2068, "first strong isolate"],
  [0x2069, "pop directional isolate"],
  [0xFEFF, "zero width no-break space"],
]);

/**
 * What a hidden character's marker says it is: "Hidden character: right-to-left override
 * (U+202E)".
 */
export function hiddenCharacterLabel(code: number): string {
  const hex = code.toString(16).toUpperCase().padStart(4, "0");
  const name = NAMES.get(code) ??
    (code < 0x20 || (code >= 0x7F && code <= 0x9F) ? "control character" : "invisible character");
  return `Hidden character: ${name} (U+${hex})`;
}

/**
 * The marker drawn in place of a hidden character: a dot, named for assistive technology and in
 * its tooltip.
 */
function marker(code: number, _description: string | null, placeholder: string): HTMLElement {
  const label = hiddenCharacterLabel(code);
  const element = document.createElement("span");
  element.className = "cm-specialChar cm-hidden-character";
  element.textContent = placeholder;
  element.title = label;
  element.setAttribute("aria-label", label);
  return element;
}

/**
 * The extension that draws every hidden character of a field as its marker. It is an editor part
 * of the second script (`codemirror/editorParts.ts`, #1174), so it imports CodeMirror's view
 * directly; an editor takes it from `blocks/shared/codemirrorParts.ts`.
 */
export function hiddenCharacterMarkers(): Extension {
  return highlightSpecialChars({
    specialChars: HIDDEN_CHARACTERS,
    render: marker,
  });
}
