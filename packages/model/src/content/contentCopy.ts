/**
 * @module
 * A copy of a content document by value (#1674, ADR-0438 addendum): the source's plain value
 * (`contentPlainValue`) turned back into the generic edits of its type, planned a type's edit limit
 * at a time and applied to a new document made by this device's writer. Only the value travels,
 * never the source's history, which may still hold text a person deleted, so a copy and its source
 * share no change and change independently. A value is read root by root as the type declares its
 * roots: a root it does not declare, a value of the wrong form, a prototype name as a key and a
 * value past the type's limits are each refused by name before anything is applied.
 *
 * ```mermaid
 * flowchart LR
 *   SOURCE["source: contentPlainValue"] --> VALUE["plain value, root by root"]
 *   VALUE --> EDITS["contentValueEdits: set a key, an item or the text"]
 *   EDITS --> PLANS["plans of at most maxEdits"]
 *   PLANS --> COPY["new document under this writer"]
 * ```
 */
import type { ContentEdit, ContentTypePart } from "@notorious/plugins";
import type { CrdtDocument } from "../crdt.ts";
import { applyContentEdits, planDocumentOf } from "./contentDocument.ts";
import { ContentEditError } from "./contentEdits.ts";

/**
 * Whether `value` is a plain record: not null, not an array.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The refusal of a value that does not read as `part`'s.
 */
function badValue(message: string): ContentEditError {
  return new ContentEditError("bad_edit", message);
}

/**
 * The edits that set a list's or a tree's items in order: each item an entry with its key, its
 * value and, in a tree, its parent.
 */
function itemEdits(root: string, items: unknown, tree: boolean): ContentEdit[] {
  if (!Array.isArray(items)) throw badValue(`root ${root} is a list of items`);
  return items.map((item) => {
    if (!isRecord(item) || typeof item["key"] !== "string") {
      throw badValue(`root ${root} holds an item with no key`);
    }
    const parent = item["parent"];
    const placed = tree && (typeof parent === "string" || parent === null) ? { parent } : {};
    return { operation: "set", root, key: item["key"], value: item["value"], ...placed };
  });
}

/**
 * The edits of one root's plain value: a text inserted whole, a map's keys set one by one, a list's
 * or a tree's items set in order.
 */
function rootEdits(
  part: ContentTypePart,
  root: string,
  value: unknown,
  textLength: (root: string) => number,
): ContentEdit[] {
  const kind = part.roots[root]?.kind;
  if (kind === "text") {
    if (typeof value !== "string") throw badValue(`root ${root} is a text`);
    // The text `create` made is replaced whole, so the copy reads as its source.
    const made = textLength(root);
    const changes = [
      ...(made > 0 ? [{ delete: made }] : []),
      ...(value === "" ? [] : [{ insert: value }]),
    ];
    return changes.length === 0 ? [] : [{ operation: "text", root, changes }];
  }
  if (kind === "list" || kind === "tree") return itemEdits(root, value, kind === "tree");
  if (!isRecord(value)) throw badValue(`root ${root} is a map of keys`);
  return Object.entries(value).map(([key, entry]) => ({
    operation: "set",
    root,
    key,
    value: entry,
  }));
}

/**
 * The edits that make `value`, a plain value of `part` as `contentPlainValue` answers it, in a
 * document made by `part`'s own `create`, whose texts are `textLength` long. A root the type does
 * not declare is refused, and a root left out is left as `create` made it. Each edit is checked
 * again as it is applied.
 */
export function contentValueEdits(
  part: ContentTypePart,
  value: unknown,
  textLength: (root: string) => number = () => 0,
): ContentEdit[] {
  if (!isRecord(value)) throw badValue("a content value is a record of its roots");
  const edits: ContentEdit[] = [];
  for (const [root, rootValue] of Object.entries(value)) {
    if (!Object.hasOwn(part.roots, root)) throw badValue(`no root ${root.slice(0, 64)}`);
    // Pushed one by one: spreading a root of hundreds of thousands of edits overflows the stack.
    for (const edit of rootEdits(part, root, rootValue, textLength)) edits.push(edit);
  }
  return edits;
}

/**
 * The most entries one copy by value holds across all its roots: past it a copy is refused by name
 * with the count, before anything is made (#1674). A dataset of 50,000 rows of five columns holds
 * about 300,000: a row's own entry and each cell.
 */
export const MAX_COPIED_ENTRIES = 600_000;

/**
 * How many entries `value`, a plain value as `contentPlainValue` answers it, holds: each key of a
 * map, each item of a list or a tree, and a text that is not empty counting one.
 */
export function contentValueEntries(value: Readonly<Record<string, unknown>>): number {
  let entries = 0;
  for (const rootValue of Object.values(value)) {
    if (typeof rootValue === "string") entries += rootValue === "" ? 0 : 1;
    else if (Array.isArray(rootValue)) entries += rootValue.length;
    else if (isRecord(rootValue)) entries += Object.keys(rootValue).length;
  }
  return entries;
}

/**
 * Applies `value` to `document` one plan at a time, handing control back after each so a caller
 * may let its thread breathe, and commits once at the end. A plan refused puts the document back
 * as it was before the copy and is thrown. Returns how many edits were applied.
 */
function* copySteps(
  document: CrdtDocument,
  part: ContentTypePart,
  value: unknown,
  message: string,
): Generator<void, number> {
  const made = planDocumentOf(document, part);
  const edits = contentValueEdits(part, value, (root) => made.text(root).length);
  const size = Math.max(1, part.limits.maxEdits);
  const mark = document.mark();
  try {
    for (let start = 0; start < edits.length; start += size) {
      applyContentEdits(document, part, edits.slice(start, start + size));
      yield;
    }
  } catch (error) {
    // A copy applies whole or not at all: the plans before the refused one are put back too.
    document.revertTo(mark, "content.copy-refused");
    throw error;
  }
  document.commit(message);
  return edits.length;
}

/**
 * Applies `value` to `document`, a document of `part` its `create` made, a plan of at most the
 * type's `maxEdits` at a time, and commits once with `message`. A plan refused puts the document
 * back as it was before the copy and is thrown, so a copy applies whole or not at all. Answers how
 * many edits were applied.
 */
export function applyContentValue(
  document: CrdtDocument,
  part: ContentTypePart,
  value: unknown,
  message: string,
): number {
  const steps = copySteps(document, part, value, message);
  for (let step = steps.next();; step = steps.next()) {
    if (step.done === true) return step.value;
  }
}

/**
 * `applyContentValue`, awaiting `between` after every plan, so a worker that holds a large copy
 * still answers its health pings (#1674). The copy is whole or nothing as the plain one is.
 */
export async function applyContentValueBetween(
  document: CrdtDocument,
  part: ContentTypePart,
  value: unknown,
  message: string,
  between: () => Promise<void>,
): Promise<number> {
  const steps = copySteps(document, part, value, message);
  for (let step = steps.next();; step = steps.next()) {
    if (step.done === true) return step.value;
    await between();
  }
}
