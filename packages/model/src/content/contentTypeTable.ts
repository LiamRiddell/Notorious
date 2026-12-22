/**
 * @module
 * The content types this process was composed with (ADR-0406 §1, §4, #1662): each plugin
 * package's model part hands in its `ContentTypePart`s, and joining checks each one whole before
 * it joins: a name of its own, claimed by no other part, roots of the kinds the edit set knows,
 * never the envelope or a header field, and limits within the core's caps. A refusal is named,
 * never thrown, and the type stays one this process does not know, read as Plugin off.
 *
 * The table holds no CRDT code, so the page and a plugin's model part may read it.
 */
import {
  CONTENT_CAPS,
  CONTENT_NAME_PATTERN,
  CONTENT_ROOT_KINDS,
  type ContentRoot,
  type ContentTypePart,
  type PluginId,
  RESERVED_ROOT_NAMES,
} from "@notorious/plugins";
import { check, type Schema } from "@notorious/validation";
import { fallbackWhenExpected } from "@notorious/validation/errors";

/**
 * A content type joined in this process, with the plugin that owns it.
 */
export interface JoinedContentType {
  readonly owner: PluginId;
  readonly part: ContentTypePart;
}

/**
 * The joined types, by name: a `Map`, so `__proto__` and `constructor` find nothing.
 */
const JOINED = new Map<string, JoinedContentType>();

/**
 * Whether `value` is a whole number from 1 to `max`.
 */
function countWithin(value: unknown, max: number): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= max;
}

/**
 * Whether `schema` reads a value without throwing: a schema the validation package made.
 */
function readsValues(schema: Schema<unknown>): boolean {
  if (typeof schema !== "object" || schema === null) return false;
  try {
    return typeof check(schema, null).ok === "boolean";
  } catch (error) {
    // A hostile part's "schema" that is no schema throws as it is read: it reads no values.
    return fallbackWhenExpected(error, false, TypeError);
  }
}

/**
 * Why one root is refused, or null.
 */
function rootProblem(name: string, root: ContentRoot): string | null {
  // The name first, then the root's form, then each kind's own bounds.
  if (!CONTENT_NAME_PATTERN.test(name)) return `names a root ${name.slice(0, 32)} of no form`;
  if (RESERVED_ROOT_NAMES.has(name)) return `names the core's ${name}, which no plugin writes`;
  if (typeof root !== "object" || root === null) return `declares ${name} as no root`;
  if (!CONTENT_ROOT_KINDS.some((kind) => kind === root.kind)) {
    return `declares ${name} of a kind the edit set does not know`;
  }
  switch (root.kind) {
    case "map":
      if (!readsValues(root.value)) return `declares ${name} with no schema`;
      return countWithin(root.maxKeys, CONTENT_CAPS.keys) ? null : `declares ${name} unbounded`;
    case "buckets":
      if (!readsValues(root.value)) return `declares ${name} with no schema`;
      if (!countWithin(root.buckets, CONTENT_CAPS.buckets)) {
        return `declares ${name} with too many buckets`;
      }
      if (!countWithin(root.bucketKeys, CONTENT_CAPS.bucketKeys)) {
        return `declares ${name} with buckets unbounded`;
      }
      return countWithin(root.maxKeys, CONTENT_CAPS.keys) ? null : `declares ${name} unbounded`;
    case "pointers":
      return countWithin(root.maxKeys, CONTENT_CAPS.keys) ? null : `declares ${name} unbounded`;
    case "text":
      return countWithin(root.maxLength, CONTENT_CAPS.textLength)
        ? null
        : `declares ${name} unbounded`;
    case "list":
    case "tree":
      if (!readsValues(root.item)) return `declares ${name} with no schema`;
      return countWithin(root.maxItems, CONTENT_CAPS.keys) ? null : `declares ${name} unbounded`;
  }
}

/**
 * Why a part's window query is refused, or null: its rows must be a list root the part declares,
 * and its readers functions (ADR-0437).
 */
function queryProblem(part: ContentTypePart): string | null {
  const query = part.query;
  if (query === undefined) return null;
  if (typeof query !== "object" || query === null) return "has a query of no form";
  const rows = typeof query.rows === "string" && Object.hasOwn(part.roots, query.rows)
    ? part.roots[query.rows]
    : undefined;
  if (rows?.kind !== "list") return "has a query whose rows are no list root it declares";
  const readers = [query.fields, query.value, query.changed];
  return readers.every((each) => typeof each === "function") ? null : "has a query of no form";
}

/**
 * The form of a plan's name: a dotted name such as `row.add`.
 */
const PLAN_NAME = /^[a-z][A-Za-z0-9]{0,31}(\.[a-z][A-Za-z0-9]{0,31}){0,3}$/;

/**
 * The most plans one content type declares.
 */
const MAX_PLANS = 64;

/**
 * Why a part's plans are refused, or null: none, or at most MAX_PLANS functions under names of
 * their own form.
 */
function plansProblem(part: ContentTypePart): string | null {
  if (part.plans === undefined) return null;
  if (typeof part.plans !== "object" || part.plans === null) return "has plans of no form";
  const names = Object.keys(part.plans);
  if (names.length > MAX_PLANS) return `declares more than ${MAX_PLANS} plans`;
  const sound = names.every((name) =>
    PLAN_NAME.test(name) && typeof Reflect.get(part.plans ?? {}, name) === "function"
  );
  return sound ? null : "has a plan under no name of its form or that is no function";
}

/**
 * Why the readers, limits and steps of a part are refused, or null.
 */
function behaviorProblem(part: ContentTypePart): string | null {
  const limits = part.limits;
  if (typeof limits !== "object" || limits === null) return "declares no limits";
  if (!countWithin(limits.maxEdits, CONTENT_CAPS.edits)) return "declares too many edits";
  if (!countWithin(limits.maxValueLength, CONTENT_CAPS.valueLength)) {
    return "declares values too long";
  }
  const functions = [part.create, part.summary, part.searchText, part.writers?.markdown];
  if (!functions.every((each) => typeof each === "function")) return "lacks a reader or create";
  const query = queryProblem(part);
  if (query !== null) return query;
  if (part.searchEntries !== undefined && typeof part.searchEntries !== "function") {
    return "has search entries of no form";
  }
  // The plans are the plugin's commands on its documents, which run inside the actor.
  const plans = plansProblem(part);
  if (plans !== null) return plans;
  if (!Array.isArray(part.steps) || part.steps.length > CONTENT_CAPS.steps) {
    return `hands in more than ${CONTENT_CAPS.steps} steps, or no list`;
  }
  const froms = part.steps.map((step) => step?.from);
  if (!froms.every((from) => countWithin(from, CONTENT_CAPS.steps))) {
    return "has a step from no version";
  }
  if (new Set(froms).size !== froms.length) return "has two steps from one version";
  return null;
}

/**
 * Why `part` may not join as `owner`'s, or null when it may.
 */
export function contentTypeProblem(owner: PluginId, part: ContentTypePart): string | null {
  if (typeof part !== "object" || part === null) return "is no content type";
  if (typeof part.type !== "string" || !CONTENT_NAME_PATTERN.test(part.type)) {
    return "names a type of no form";
  }
  const held = JOINED.get(part.type);
  if (held !== undefined && held.part !== part) {
    return `names the type ${part.type} for the ${owner} plugin, which the ${held.owner} plugin owns`;
  }
  const roots = part.roots;
  if (typeof roots !== "object" || roots === null) return "declares no roots";
  const names = Object.keys(roots);
  if (names.length === 0 || names.length > CONTENT_CAPS.roots) return "declares too many roots";
  for (const name of names) {
    const problem = rootProblem(name, Reflect.get(roots, name));
    if (problem !== null) return problem;
  }
  return behaviorProblem(part);
}

/**
 * Joins `part` as `owner`'s type when `contentTypeProblem` accepts it, and answers why it did not
 * join, or null. The same part joined again joins nothing and is no refusal.
 */
export function joinContentType(owner: PluginId, part: ContentTypePart): string | null {
  const problem = contentTypeProblem(owner, part);
  if (problem !== null) return problem;
  if (!JOINED.has(part.type)) JOINED.set(part.type, Object.freeze({ owner, part }));
  return null;
}

/**
 * The joined type named `type`, or undefined for a type no composed plugin registers and for
 * anything that is no type's name.
 */
export function contentTypeOf(type: unknown): JoinedContentType | undefined {
  return typeof type === "string" ? JOINED.get(type) : undefined;
}

/**
 * Every joined type, in the order it joined.
 */
export function contentTypes(): readonly JoinedContentType[] {
  return [...JOINED.values()];
}
