/**
 * @module
 * The edits of a list or tree root's items (ADR-0406 §3, `contentRoots.ts` for the layout): `set`
 * adds, replaces or removes an item by id, and `move` takes it to a place among its siblings, under
 * a parent in a tree. Each answers the edits that undo it.
 */
import type { LoroDoc } from "loro-crdt";
import type { ContentEdit, ListRoot, TreeRoot } from "@notorious/plugins";
import { ContentEditError } from "./contentEdits.ts";
import { orderedIds, orderOf, parentsOf, readParent } from "./contentRoots.ts";

/**
 * Removes every place of `id` from a root's order.
 */
function removeFromOrder(loro: LoroDoc, root: string, id: string): void {
  const order = orderOf(loro, root);
  for (let index = order.length - 1; index >= 0; index -= 1) {
    if (order.get(index) === id) order.delete(index, 1);
  }
}

/**
 * The ids read under `parent` (a list's every item), in order.
 */
function siblings(loro: LoroDoc, root: string, tree: boolean, parent: string | null): string[] {
  const ids = orderedIds(loro, root);
  return tree ? ids.filter((id) => readParent(loro, root, id) === parent) : ids;
}

/**
 * Puts `id` into the order before the sibling now at `index`, or after the last sibling.
 */
function placeAmong(loro: LoroDoc, root: string, id: string, among: string[], index: number) {
  const order = orderOf(loro, root);
  const before = among.filter((each) => each !== id)[index];
  const after = among.filter((each) => each !== id).at(-1);
  removeFromOrder(loro, root, id);
  const anchor = before ?? after;
  if (anchor === undefined) {
    order.push(id);
    return;
  }
  const at = order.toArray().indexOf(anchor);
  order.insert(before === undefined ? at + 1 : at, id);
}

/**
 * Where an item is now: its parent in a tree and its index among its siblings.
 */
function placeOf(loro: LoroDoc, root: string, tree: boolean, id: string) {
  const parent = tree ? readParent(loro, root, id) : null;
  return { parent, index: siblings(loro, root, tree, parent).indexOf(id) };
}

/**
 * Whether `ancestor` is `id` or one of the parents `id` is read under.
 */
function leadsTo(loro: LoroDoc, root: string, id: string, ancestor: string): boolean {
  let current: string | null = ancestor;
  const visited = new Set<string>();
  while (current !== null && !visited.has(current)) {
    if (current === id) return true;
    visited.add(current);
    current = readParent(loro, root, current);
  }
  return false;
}

/**
 * Adds, replaces or removes an item, answering its inverse.
 */
function setItem(
  loro: LoroDoc,
  root: ListRoot | TreeRoot,
  edit: ContentEdit & { operation: "set" },
): readonly ContentEdit[] {
  const items = loro.getMap(edit.root);
  const tree = root.kind === "tree";
  const before: unknown = items.get(edit.key);
  if (before !== undefined) {
    const place = placeOf(loro, edit.root, tree, edit.key);
    if (edit.value !== null) {
      items.set(edit.key, edit.value);
      return [{ operation: "set", root: edit.root, key: edit.key, value: before }];
    }
    items.delete(edit.key);
    removeFromOrder(loro, edit.root, edit.key);
    if (tree) parentsOf(loro, edit.root).delete(edit.key);
    const back = { operation: "set", root: edit.root, key: edit.key, value: before } as const;
    const move = { operation: "move", root: edit.root, key: edit.key, index: place.index } as const;
    // Undone in order: the item comes back first, then goes to its place.
    return tree
      ? [{ ...back, parent: place.parent }, { ...move, parent: place.parent }]
      : [back, move];
  }
  if (edit.value === null) return [];
  if (items.size >= root.maxItems) {
    throw new ContentEditError("too_large", `${edit.root} holds as many items as its type allows`);
  }
  const parent = tree ? edit.parent ?? null : null;
  if (parent !== null && items.get(parent) === undefined) {
    throw new ContentEditError("missing_item", `${edit.root} holds no parent the edit names`);
  }
  items.set(edit.key, edit.value);
  if (parent !== null) parentsOf(loro, edit.root).set(edit.key, parent);
  orderOf(loro, edit.root).push(edit.key);
  return [{ operation: "set", root: edit.root, key: edit.key, value: null }];
}

/**
 * Moves an item to `index` among its siblings, under `parent` in a tree, answering its inverse.
 */
function moveItem(
  loro: LoroDoc,
  root: ListRoot | TreeRoot,
  edit: ContentEdit & { operation: "move" },
): readonly ContentEdit[] {
  const tree = root.kind === "tree";
  if (loro.getMap(edit.root).get(edit.key) === undefined) {
    throw new ContentEditError("missing_item", `${edit.root} holds no item the move names`);
  }
  const was = placeOf(loro, edit.root, tree, edit.key);
  const parent = tree ? (edit.parent === undefined ? was.parent : edit.parent) : null;
  if (parent !== null && loro.getMap(edit.root).get(parent) === undefined) {
    throw new ContentEditError("missing_item", `${edit.root} holds no parent the move names`);
  }
  if (parent !== null && leadsTo(loro, edit.root, edit.key, parent)) {
    throw new ContentEditError(
      "bad_edit",
      `a move on ${edit.root} would put an item inside itself`,
    );
  }
  if (tree) {
    if (parent === null) parentsOf(loro, edit.root).delete(edit.key);
    else parentsOf(loro, edit.root).set(edit.key, parent);
  }
  placeAmong(loro, edit.root, edit.key, siblings(loro, edit.root, tree, parent), edit.index);
  const back = { operation: "move", root: edit.root, key: edit.key, index: was.index } as const;
  return [tree ? { ...back, parent: was.parent } : back];
}

/**
 * Applies a checked `set` or `move` to a list or tree root, answering the edits that undo it.
 */
export function applyItemEdit(
  loro: LoroDoc,
  root: ListRoot | TreeRoot,
  edit: ContentEdit & { operation: "set" | "move" },
): readonly ContentEdit[] {
  return edit.operation === "set" ? setItem(loro, root, edit) : moveItem(loro, root, edit);
}
