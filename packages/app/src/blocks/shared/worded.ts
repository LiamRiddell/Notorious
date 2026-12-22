/**
 * @module
 * Words that are said when they are read (#1057, ADR-0272). A toolbar control, a menu row or a
 * tool's choice is declared once, at module load, but the words on it belong to the language shown
 * when the bar or the menu is drawn, and the English of a bar is in a slice that arrives after
 * the modules do (ADR-0275). So the declaration holds the message's id and `label` reads the
 * catalog each time it is read, never at load.
 */
import type { MessageValues } from "@notorious/i18n";
import { translate, useTranslate } from "../../language.ts";
import type { MessageId } from "../../messages/english.ts";

// The blocks' files reach the catalog through this one door (the boundary lint, ADR-0020).
export { translate, useTranslate };
export type { MessageId };

/**
 * `shape` with its `label` in the language shown now: the declaration of a control, a row or a
 * choice made once, whose words are looked up each time they are read. A getter on `shape` stays a
 * getter, so a second word (a category) can be read the same way. `values` are the message's
 * arguments, when it has any (the key a choice message selects on). The result is frozen.
 */
export function worded<Shape extends { readonly label: string }>(
  id: MessageId,
  shape: Omit<Shape, "label">,
  values?: MessageValues,
): Omit<Shape, "label"> & { readonly label: string } {
  return wordedWith(() => translate(id, values), shape);
}

/**
 * `shape` with its `label` read from `label` each time it is read, as `worded` makes it; a plugin's
 * words make theirs through it (`pluginWords.ts`, ADR-0401). The result is frozen.
 */
export function wordedWith<Shape extends { readonly label: string }>(
  label: () => string,
  shape: Omit<Shape, "label">,
): Omit<Shape, "label"> & { readonly label: string } {
  // The properties are copied as they are defined, so a getter is not read until it is asked for.
  const made = Object.create(Object.prototype, {
    ...Object.getOwnPropertyDescriptors(shape),
    label: { get: label, enumerable: true },
  });
  return Object.freeze(made);
}
