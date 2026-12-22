/**
 * @module
 * What a change to the asset registry may hold (ADR-0404 section 3, #1664), checked before the
 * change goes in. The registry is read by named keys, but Loro loads a whole map the first time any
 * of its keys is read, so one entry a hostile replica gave 200,000 keys or a 5 MB value took
 * 150 ms of a read of 100 assets that must take 10. Nothing the registry's own code writes comes
 * near that, so a change that does not look like the registry's own is refused whole, and with it
 * the rest of its writer's chain, before it reaches the document:
 *
 * - a change holds at most `MAX_REGISTRY_CHANGE_OPERATIONS` operations, and a chunk at most
 *   `MAX_REGISTRY_CHUNK_OPERATIONS` (the vault counts a chunk's from its header);
 * - it touches only the root maps `meta` (its `schema`), `assetIds` (an id to true) and
 *   `asset:<id>` (the named fields of an entry), by setting or deleting a key, never a list, text,
 *   tree or nested container;
 * - every value is a number, a boolean, or text of at most `MAX_REGISTRY_TEXT` characters.
 *
 * The changes are read in a detached copy of the document, so none is applied to find out.
 */
import { ASSET_ID_PATTERN } from "./assetRegistry.ts";
import { isNotoriousError } from "@notorious/validation/errors";
import type { CrdtDocument } from "../crdt.ts";
import { type Behind, type UpdateSpan, withScratch } from "../incomingChanges.ts";

/**
 * The most operations one change to the registry holds. Adding an asset writes about ten.
 */
export const MAX_REGISTRY_CHANGE_OPERATIONS = 256;

/**
 * The most operations one registry chunk holds: a bulk trash of every asset is one chunk of one
 * operation each. The keys an entry may hold bound what a flood can cost a read; this bounds what
 * reading a chunk costs.
 */
export const MAX_REGISTRY_CHUNK_OPERATIONS = 50_000;

/**
 * The longest text value in the registry: a blob's 64 hex digits, a type's 72 characters, the
 * device's word of 120.
 */
export const MAX_REGISTRY_TEXT = 200;

/**
 * The keys of an asset's root map: the named fields of an entry, and the three reserved for later
 * releases (ADR-0404 section 3).
 */
export const REGISTRY_ENTRY_KEYS: ReadonlySet<string> = new Set([
  "kind",
  "type",
  "blob",
  "bytes",
  "label",
  "addedBy",
  "added",
  "project",
  "trashed",
  "thread",
  "derivedFrom",
  "link",
]);

/**
 * What Loro writes first in the text that stands for a nested container: a parrot, then a colon.
 */
const NESTED_CONTAINER_MARK = String.fromCodePoint(0x1f99c) + ":";

const ENTRY_CONTAINER = /^cid:root-asset:([^:]+):Map$/;

/**
 * Why a value is not one the registry holds, or null when it is.
 */
function valueProblem(value: unknown): string | null {
  if (typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? null : "not a finite number";
  if (typeof value !== "string") return "not a number, a boolean or text";
  // Loro writes a nested container into a map as text that starts with its parrot mark.
  if (value.startsWith(NESTED_CONTAINER_MARK)) return "a nested container";
  return value.length <= MAX_REGISTRY_TEXT ? null : "text too long";
}

/**
 * Why one operation is not one the registry writes, or null when it is.
 */
function operationProblem(container: string, content: unknown): string | null {
  const type: unknown = typeof content === "object" && content !== null
    ? Reflect.get(content, "type")
    : undefined;
  const key: unknown = typeof content === "object" && content !== null
    ? Reflect.get(content, "key")
    : undefined;
  if (type !== "insert" && type !== "delete") return "not a map operation";
  if (typeof key !== "string") return "no key";
  const value: unknown = type === "insert" && typeof content === "object" && content !== null
    ? Reflect.get(content, "value")
    : true;
  const found = valueProblem(value);
  if (found !== null) return found;
  if (container === "cid:root-meta:Map") return key === "schema" ? null : "an unknown meta key";
  if (container === "cid:root-assetIds:Map") {
    return ASSET_ID_PATTERN.test(key) ? null : "a key that is not an asset id";
  }
  const entry = ENTRY_CONTAINER.exec(container);
  if (entry === null || !ASSET_ID_PATTERN.test(entry[1] ?? "")) return "an unknown container";
  return REGISTRY_ENTRY_KEYS.has(key) ? null : "an unknown entry key";
}

/**
 * The spans of the changes in \`blobs\` that do not look like the registry's own, among the
 * changes \`document\` does not hold yet: too many operations, a container, key or value the
 * registry never writes. Nothing is applied to \`document\`.
 */
export function registryViolations(
  document: CrdtDocument,
  blobs: readonly Uint8Array[],
): UpdateSpan[] {
  if (blobs.length === 0) return [];
  return withScratch(document, blobs, (copy, held) => violationsIn(copy, held));
}

/**
 * The violating spans among the changes \`copy\` holds past \`held\`.
 */
function violationsIn(copy: Behind, held: ReadonlyMap<string, number>): UpdateSpan[] {
  const found: UpdateSpan[] = [];
  const small: UpdateSpan[] = [];
  for (const [peer, list] of copy.getAllChanges()) {
    const known = held.get(peer) ?? 0;
    for (const change of list) {
      const to = change.counter + change.length;
      if (to <= known) continue;
      const span = { peer, from: Math.max(change.counter, known), to };
      if (to - span.from > MAX_REGISTRY_CHANGE_OPERATIONS) found.push(span);
      else small.push(span);
    }
  }
  // Only the changes of a reasonable size are read operation by operation.
  for (const span of small) {
    if (changeProblem(copy, span) !== null) found.push(span);
  }
  return found;
}

/**
 * Why the change in \`span\` is not the registry's own, or null when it is.
 */
function changeProblem(copy: Behind, span: UpdateSpan): string | null {
  let changes;
  try {
    changes = copy.exportJsonInIdSpan({
      peer: span.peer,
      counter: span.from,
      length: span.to - span.from,
    });
  } catch (error) {
    // Loro refuses ids it does not hold as text or an Error; a fault in the caller goes on.
    if (isNotoriousError(error)) throw error;
    return "does not read";
  }
  for (const change of changes) {
    for (const operation of change.ops) {
      const found = operationProblem(operation.container, operation.content);
      if (found !== null) return found;
    }
  }
  return null;
}
