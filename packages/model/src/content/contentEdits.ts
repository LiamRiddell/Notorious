/**
 * @module
 * The checks of the generic edit set (ADR-0406 §3, #1662), made on every edit a plan or a step
 * answers before anything of it is applied: an edit of the set's three forms with exactly its
 * fields, on a root the type declares (never the envelope or a header field), of the root's kind,
 * with a key of a bounded length and a value that is plain data its schema reads. A plain value is
 * JSON: no class, no function, no cycle, nothing deeper than `MAX_VALUE_DEPTH`, so no edit can make
 * a child container or reach past the data. The checks hold no CRDT code.
 */
import {
  ASSET_REF,
  CONTENT_CAPS,
  type ContentEdit,
  type ContentRoot,
  type ContentTypePart,
  RESERVED_ROOT_NAMES,
  type TextChange,
} from "@notorious/plugins";
import { check, ownField, type Schema } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * Why the content actor refused an edit, by name.
 */
export type ContentRefusalReason =
  | "not_owner"
  | "header_field"
  | "undeclared_root"
  | "wrong_root"
  | "outside_schema"
  | "not_plain"
  | "bad_edit"
  | "too_many"
  | "too_large"
  | "missing_item"
  | "newer_document"
  | "across_update"
  | "plan_failed"
  | "migrating"
  | "update_required";

/**
 * A refused edit, or an edit refused for the document as a whole (`update_required`), with why.
 * The message names the reason, the root and the type, never a value from the document.
 */
export class ContentEditError extends InvalidOperationError {
  readonly reason: ContentRefusalReason;

  constructor(reason: ContentRefusalReason, message: string) {
    super({
      code: reason === "update_required" ? "content.update-required" : "content.edit-refused",
      message,
      context: { reason },
    });
    this.name = "ContentEditError";
    this.reason = reason;
  }
}

/**
 * The deepest a plain value may nest.
 */
export const MAX_VALUE_DEPTH = 32;

/**
 * The fields each form of edit takes, so no other field (a container's, a prototype's) rides in.
 */
const EDIT_FIELDS: Readonly<Record<ContentEdit["operation"], readonly string[]>> = {
  set: ["operation", "root", "key", "value", "parent"],
  text: ["operation", "root", "changes"],
  move: ["operation", "root", "key", "index", "parent"],
};

/**
 * Whether `value` is plain data: null, a boolean, a finite number, a string, an array or a plain
 * object of plain data, at most `depth` levels deep, with no cycle.
 */
export function isPlainValue(value: unknown, depth = MAX_VALUE_DEPTH): boolean {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || depth <= 0) return false;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return false;
    return value.every((item) => isPlainValue(item, depth - 1));
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  return Object.keys(value).every((key) => isPlainValue(ownField(value, key), depth - 1));
}

/**
 * The length of `value` as JSON, or Infinity when it cannot be written as JSON.
 */
function jsonLength(value: unknown): number {
  const written = JSON.stringify(value);
  return typeof written === "string" ? written.length : Number.POSITIVE_INFINITY;
}

/**
 * Whether `edit` is an object holding only the fields of its form.
 */
function hasOnlyItsFields(edit: object, operation: ContentEdit["operation"]): boolean {
  if (Object.getPrototypeOf(edit) !== Object.prototype) return false;
  return Object.keys(edit).every((key) => EDIT_FIELDS[operation].includes(key));
}

/**
 * Whether `value` is a key of the bounded length a root's key takes.
 */
function isKey(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= CONTENT_CAPS.key;
}

/**
 * The schema a `set` on `root` reads its value with.
 */
function schemaOf(root: ContentRoot): Schema<unknown> | null {
  if (root.kind === "map" || root.kind === "buckets") return root.value;
  if (root.kind === "pointers") return ASSET_REF;
  if (root.kind === "list" || root.kind === "tree") return root.item;
  return null;
}

/**
 * Why a `set` is refused on its declared root, or null.
 */
function setProblem(
  edit: ContentEdit & { operation: "set" },
  root: ContentRoot,
  part: ContentTypePart,
): ContentEditError | null {
  if (!isKey(edit.key)) return refusal("bad_edit", `a key of ${edit.root} is out of bounds`);
  const parent = edit.parent;
  if (parent !== undefined && (root.kind !== "tree" || (parent !== null && !isKey(parent)))) {
    return refusal("bad_edit", `a parent is given on ${edit.root}, which takes none`);
  }
  if (edit.value === null) return null;
  if (!isPlainValue(edit.value)) {
    return refusal("not_plain", `a value for ${edit.root} is not plain data`);
  }
  if (jsonLength(edit.value) > part.limits.maxValueLength) {
    return refusal("too_large", `a value for ${edit.root} is longer than its type allows`);
  }
  const schema = schemaOf(root);
  if (schema === null) return refusal("wrong_root", `${edit.root} is a text, which takes no set`);
  if (!check(schema, edit.value).ok) {
    return refusal("outside_schema", `a value for ${edit.root} is outside its schema`);
  }
  return null;
}

/**
 * Whether `change` is one text change of the three forms, with a count or a string in bounds.
 */
function isTextChange(change: unknown): change is TextChange {
  if (typeof change !== "object" || change === null || Array.isArray(change)) return false;
  const keys = Object.keys(change);
  if (keys.length !== 1 || Object.getPrototypeOf(change) !== Object.prototype) return false;
  const value = ownField(change, keys[0] ?? "");
  if (keys[0] === "insert") return typeof value === "string";
  if (keys[0] !== "retain" && keys[0] !== "delete") return false;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

/**
 * Why a `text` or a `move` is refused on its declared root, or null.
 */
function textOrMoveProblem(
  edit: ContentEdit,
  root: ContentRoot,
  part: ContentTypePart,
  raw: object,
): ContentEditError | null {
  if (edit.operation === "text") {
    if (root.kind !== "text") return refusal("wrong_root", `${edit.root} is not a text`);
    const changes = ownField(raw, "changes");
    if (!Array.isArray(changes) || changes.length > part.limits.maxEdits) {
      return refusal("too_many", `the changes to ${edit.root} are no list or too many`);
    }
    return changes.every(isTextChange)
      ? null
      : refusal("bad_edit", `a change to ${edit.root} is of no form`);
  }
  if (edit.operation !== "move") return refusal("bad_edit", "an edit is of no form");
  if (root.kind !== "list" && root.kind !== "tree") {
    return refusal("wrong_root", `${edit.root} holds no items to move`);
  }
  const index: unknown = edit.index;
  if (!isKey(edit.key) || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) {
    return refusal("bad_edit", `a move on ${edit.root} names no item or no place`);
  }
  const parent = edit.parent;
  if (parent !== undefined && (root.kind !== "tree" || (parent !== null && !isKey(parent)))) {
    return refusal("bad_edit", `a parent is given on ${edit.root}, which takes none`);
  }
  return null;
}

/**
 * A refusal with its reason and words.
 */
function refusal(reason: ContentRefusalReason, message: string): ContentEditError {
  return new ContentEditError(reason, message);
}

/**
 * Why one edit is refused for `part`, or null when it may be applied. Reads every field of the
 * edit as untrusted: an edit of another form, one with a field of no form, a reserved or
 * undeclared root, a value that is not plain or is outside its schema are each refused by name.
 */
export function contentEditProblem(edit: unknown, part: ContentTypePart): ContentEditError | null {
  // The edit is untrusted: its form first, then its fields, then its root, then its value.
  if (typeof edit !== "object" || edit === null || Array.isArray(edit)) {
    return refusal("bad_edit", "an edit is of no form");
  }
  const operation = ownField(edit, "operation");
  if (operation !== "set" && operation !== "text" && operation !== "move") {
    return refusal("not_plain", "an edit is of no form the edit set has, such as a container");
  }
  if (!hasOnlyItsFields(edit, operation)) {
    return refusal("not_plain", `a ${operation} carries a field the edit set does not have`);
  }
  const rootName = ownField(edit, "root");
  if (typeof rootName !== "string") return refusal("bad_edit", "an edit names no root");
  if (RESERVED_ROOT_NAMES.has(rootName)) {
    return refusal("header_field", `${rootName.slice(0, 32)} is the core's, which no plan writes`);
  }
  const root = Object.hasOwn(part.roots, rootName) ? part.roots[rootName] : undefined;
  if (root === undefined) {
    return refusal("undeclared_root", `${part.type} declares no root ${rootName.slice(0, 32)}`);
  }
  if (operation === "text") {
    return textOrMoveProblem({ operation, root: rootName, changes: [] }, root, part, edit);
  }
  const typed = readEdit(edit, operation);
  if (typed === null) return refusal("bad_edit", `a ${operation} is of no form`);
  return typed.operation === "set"
    ? setProblem(typed, root, part)
    : textOrMoveProblem(typed, root, part, edit);
}

/**
 * The edit as its form, read field by field, or null when a field the form needs is missing.
 */
function readEdit(edit: object, operation: ContentEdit["operation"]): ContentEdit | null {
  // Each field is read as an own field only, so a prototype never supplies one.
  const root = ownField(edit, "root");
  const key = ownField(edit, "key");
  if (typeof root !== "string") return null;
  const parentField = ownField(edit, "parent");
  const parent = typeof parentField === "string" || parentField === null ? parentField : undefined;
  // A parent of no form is refused, never dropped: the edit would land somewhere it did not ask.
  if (Object.hasOwn(edit, "parent") && parent === undefined) return null;
  if (operation === "text") {
    const changes = ownField(edit, "changes");
    return Array.isArray(changes) && changes.every(isTextChange)
      ? { operation, root, changes }
      : null;
  }
  if (typeof key !== "string") return null;
  if (operation === "set") {
    if (!Object.hasOwn(edit, "value")) return null;
    const value = ownField(edit, "value");
    return parent === undefined
      ? { operation, root, key, value }
      : { operation, root, key, value, parent };
  }
  const index = ownField(edit, "index");
  if (typeof index !== "number") return null;
  return parent === undefined
    ? { operation, root, key, index }
    : { operation, root, key, index, parent };
}

/**
 * A checked `set` with its value as its root's schema reads it, so a field the schema does not
 * describe is never stored.
 */
function readValue(edit: ContentEdit & { operation: "set" }, part: ContentTypePart): ContentEdit {
  const root = part.roots[edit.root];
  const schema = root === undefined ? null : schemaOf(root);
  if (edit.value === null || schema === null) return edit;
  const read = check(schema, edit.value);
  return read.ok ? { ...edit, value: read.value } : edit;
}

/**
 * Every edit of a plan read and checked, or the first refusal. More edits than the type's limit
 * are refused whole.
 */
export function checkContentEdits(
  edits: unknown,
  part: ContentTypePart,
  maxEdits: number = part.limits.maxEdits,
): readonly ContentEdit[] | ContentEditError {
  if (!Array.isArray(edits)) return refusal("bad_edit", "a plan answered no list of edits");
  if (edits.length > maxEdits) {
    return refusal("too_many", `a plan answered more edits than ${part.type} allows`);
  }
  const checked: ContentEdit[] = [];
  for (const edit of edits) {
    const problem = contentEditProblem(edit, part);
    if (problem !== null) return problem;
    const operation = ownField(edit, "operation");
    const typed = operation === "set" || operation === "text" || operation === "move"
      ? readEdit(edit, operation)
      : null;
    if (typed === null) return refusal("bad_edit", "an edit is of no form");
    checked.push(typed.operation === "set" ? readValue(typed, part) : typed);
  }
  return checked;
}
