/**
 * @module
 * A text root's edit (ADR-0406 §3): a list of changes (keep, add, remove) applied to one Loro text,
 * with its inverse worked out from the text as it was. Positions count UTF-16 code units, as the
 * CRDT's JavaScript binding and every string here do.
 */
import type { LoroText } from "loro-crdt";
import type { ContentEdit, TextChange } from "@notorious/plugins";
import { ContentEditError } from "./contentEdits.ts";

/**
 * The changes that undo `changes` on `before`, and the length the text has after them; throws when
 * a change keeps or removes past the end.
 */
export function invertTextChanges(
  before: string,
  changes: readonly TextChange[],
  root: string,
): { readonly inverse: TextChange[]; readonly length: number } {
  const inverse: TextChange[] = [];
  let cursor = 0;
  let length = before.length;
  for (const change of changes) {
    if ("insert" in change) {
      if (change.insert.length > 0) inverse.push({ delete: change.insert.length });
      length += change.insert.length;
      continue;
    }
    const count = "retain" in change ? change.retain : change.delete;
    if (cursor + count > before.length) {
      throw new ContentEditError("bad_edit", `a change to ${root} reaches past its end`);
    }
    if ("retain" in change) inverse.push({ retain: count });
    else {
      inverse.push({ insert: before.slice(cursor, cursor + count) });
      length -= count;
    }
    cursor += count;
  }
  return { inverse, length };
}

/**
 * Applies a checked `text` edit to `text`, refusing one that would make it longer than
 * `maxLength`, and answers its inverse.
 */
export function applyText(
  text: LoroText,
  edit: ContentEdit & { operation: "text" },
  maxLength: number,
): ContentEdit {
  const { inverse, length } = invertTextChanges(text.toString(), edit.changes, edit.root);
  if (length > maxLength) {
    throw new ContentEditError("too_large", `${edit.root} would be longer than its type allows`);
  }
  if (edit.changes.length > 0) text.applyDelta([...edit.changes]);
  return { operation: "text", root: edit.root, changes: inverse };
}
