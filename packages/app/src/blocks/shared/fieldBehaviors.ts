/**
 * @module
 * The behaviors a kind's fields are made from: a title of at most 500 characters on one line,
 * and a body of at most 1,000,000 characters, the limits the board holds every block to.
 */
import { MAX_TITLE } from "@notorious/protocol";
import type { Point } from "@notorious/canvas";
import { translate } from "../../language.ts";
import type { MessageId } from "../../messages/english.ts";
import type { EditRequest, FieldBehavior } from "./editingContract.ts";

/**
 * The words of a field: the id of a core message, a function that says a plugin's own message
 * (its words part, ADR-0401), or none (`""`) for a field that has no placeholder. The field says
 * them in the language shown each time they are read, so a behavior made once, at module load,
 * never holds a language.
 */
export type FieldWords = MessageId | "" | (() => string);

/**
 * The text of a field's words in the language shown.
 */
function wordsOf(words: FieldWords): string {
  if (typeof words === "function") return words();
  return words === "" ? "" : translate(words);
}

/**
 * The most characters a block's body holds (`@notorious/model`'s `MAX_TEXT`).
 */
export const MAX_BODY = 1_000_000;

/**
 * A title field: one line of at most MAX_TITLE characters, a pasted line break read as a
 * space, and Enter moving to the field after it unless `enter` says otherwise.
 */
export function titleField(
  label: FieldWords,
  placeholder: FieldWords,
  changes: Partial<FieldBehavior> = {},
): FieldBehavior {
  return fieldOf(true, label, placeholder, changes);
}

/**
 * A body field: lines that wrap, at most MAX_BODY characters, Enter a new line.
 */
export function bodyField(
  label: FieldWords,
  placeholder: FieldWords,
  changes: Partial<FieldBehavior> = {},
): FieldBehavior {
  return fieldOf(false, label, placeholder, changes);
}

/**
 * A field of one line (a title) or of wrapping lines (a body), whose label and placeholder are
 * read in the language shown each time they are asked for.
 */
function fieldOf(
  oneLine: boolean,
  label: FieldWords,
  placeholder: FieldWords,
  changes: Partial<FieldBehavior>,
): FieldBehavior {
  return Object.freeze({
    singleLine: oneLine,
    wraps: !oneLine,
    maxLength: oneLine ? MAX_TITLE : MAX_BODY,
    enter: oneLine ? "next" : "newline",
    tab: "stay",
    backToPrevious: false,
    get label() {
      return wordsOf(label);
    },
    get placeholder() {
      return wordsOf(placeholder);
    },
    ...changes,
  });
}

/**
 * The request a double click or a click on a selected block makes: the caret at the board point
 * clicked, in the field under it.
 */
export function caretAt(at: Point): EditRequest {
  return { entry: "pointer", caret: at };
}
