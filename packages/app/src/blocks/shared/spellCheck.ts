/**
 * @module
 * Spell check in the editors (#212, ADR-0177): the browser's own spell checker underlines
 * misspelled words in every field an edit opens, a sticky's, a note's, a text block's, a shape's
 * and a frame's name, through the field's `spellcheck` attribute. It follows this device's
 * "Check spelling" setting, on unless the person turned it off, which reaches the fields through
 * `SpellCheckContext`. A note's Solve expressions are left out line by line
 * (`EXPRESSION_LINE_ATTRIBUTES`), so `12 GBP` or `rent = 1200` is never underlined.
 * Autocorrect stays off: a field never changes what was typed on its own. This module holds no
 * CodeMirror value, so the board screen and the settings read it in the page's first script; the
 * field's extension is spellCheckField.ts, loaded with the editors (ADR-0167).
 */
import { createContext } from "react";

/**
 * Whether the fields of an edit check spelling: this device's "Check spelling" setting, on by
 * default, so an editor drawn with no setting in reach (a story, a test) checks spelling.
 */
export const SpellCheckContext = createContext<boolean>(true);

/**
 * Whether a kept "Check spelling" setting checks spelling: anything but "off" does, so a missing
 * or unknown value keeps the default.
 */
export function checksSpelling(kept: unknown): boolean {
  return kept !== "off";
}

/**
 * The attributes of a field's editable element for the setting: `spellcheck` on or off, with
 * autocorrect and autocapitalize kept off either way.
 */
export function spellCheckAttributes(on: boolean): Readonly<Record<string, string>> {
  return Object.freeze({
    spellcheck: on ? "true" : "false",
    autocorrect: "off",
    autocapitalize: "off",
  });
}

/**
 * The attributes of a line of a note that Solve reads as an expression: never spell checked,
 * whatever the setting, since names, units and numbers are not words of a dictionary.
 */
export const EXPRESSION_LINE_ATTRIBUTES: Readonly<Record<string, string>> = Object.freeze({
  spellcheck: "false",
});
