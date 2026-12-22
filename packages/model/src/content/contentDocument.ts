/**
 * @module
 * A content document (ADR-0404 §2, ADR-0406, #1662): a vault document of kind `content`, whose
 * `doc.json` names its type, holding a core-owned envelope and the roots its type declares. The
 * envelope is the `meta` map: `core`, the envelope's own schema, and grow-only `v.<n>: true` keys,
 * the owner's data versions reached, read as the highest `n`, so a version never goes backward on
 * a merge. A plan reads the document through a `PlanDocument`; the edits it answers are checked
 * (`contentEdits.ts`) and applied here, each with its inverse worked out first.
 *
 * ```mermaid
 * flowchart LR
 *   PLAN["A plan reads PlanDocument"] --> EDITS["ContentEdits"]
 *   EDITS --> CHECK["checkContentEdits"]
 *   CHECK --> APPLY["applyContentEdits: inverse first, then the edit"]
 *   APPLY -->|"one fails"| BACK["The document goes back"]
 * ```
 */
import type { LoroDoc, LoroMap } from "loro-crdt";
import type {
  BucketsRoot,
  ContentEdit,
  ContentTypePart,
  PlanDocument,
  PlanEntry,
} from "@notorious/plugins";
import { CrdtDocument, loroOf } from "../crdt.ts";
import { ANY_WITNESS, believedVersions, stepReaches, type VersionWitness } from "../versionKeys.ts";
import { checkContentEdits, ContentEditError } from "./contentEdits.ts";
import {
  bucketCount,
  bucketCountKey,
  bucketedSize,
  bucketOf,
  bucketReader,
  orderedIds,
  rootEntries,
} from "./contentRoots.ts";
import { applyItemEdit } from "./contentItems.ts";
import { applyText } from "./contentText.ts";

/**
 * The envelope's schema this build writes and reads.
 */
export const CONTENT_ENVELOPE_SCHEMA = 1;

/**
 * The key of data version `version` in the envelope.
 */
export function contentVersionKey(version: number): string {
  return `v.${version}`;
}

/**
 * The form of a version key.
 */
const VERSION_KEY = /^v\.([1-9][0-9]{0,8})$/;

/**
 * Whether a commit message made a content document's version key `version`: the document's
 * creation, or a step commit reaching it.
 */
function isContentStep(message: string, version: number): boolean {
  return message.endsWith(`:created-at-${version}`) && message.startsWith("content.create:") ||
    stepReaches(message, "content.step:", version);
}

/**
 * The data versions a document's envelope holds and `witness` believes, lowest first (ADR-0404
 * §2, §4): a key no creation or step commit wrote, from a device the ledger does not admit, or
 * above every version a ledger device runs of `plugin`, is left out.
 */
export function contentVersions(
  document: CrdtDocument,
  witness: VersionWitness = ANY_WITNESS,
  plugin = "",
): readonly number[] {
  const loro = loroOf(document);
  return believedVersions(loro, "meta", VERSION_KEY, plugin, isContentStep, witness).versions;
}

/**
 * The document's data version: the highest version key it holds, or 0 for none.
 */
export function contentVersion(
  document: CrdtDocument,
  witness: VersionWitness = ANY_WITNESS,
  plugin = "",
): number {
  return contentVersions(document, witness, plugin).at(-1) ?? 0;
}

/**
 * Marks data version `version` reached in the envelope, a grow-only key, uncommitted: written by
 * a migration step's commit, never by a plan.
 */
export function markContentVersion(document: CrdtDocument, version: number): void {
  loroOf(document).getMap("meta").set(contentVersionKey(version), true);
}

/**
 * The envelope's schema, or null when the document holds no envelope a build can read.
 */
export function contentEnvelope(document: CrdtDocument): number | null {
  const core: unknown = loroOf(document).getMap("meta").get("core");
  return typeof core === "number" && Number.isSafeInteger(core) && core >= 1 ? core : null;
}

/**
 * A document as `part`'s plans read it. Each root's entries are read once per view, so paging a
 * root costs one read of it; make a new view after edits are applied.
 */
export function planDocumentOf(
  document: CrdtDocument,
  part: ContentTypePart,
  bothShapes = false,
): PlanDocument {
  // Each root is read once per view, and only a declared root is read at all: a plan asking for
  // another root, or for a root by the wrong kind, finds nothing.
  const loro = loroOf(document);
  const entries = new Map<string, readonly PlanEntry[]>();
  const read = (root: string): readonly PlanEntry[] => {
    const declared = Object.hasOwn(part.roots, root) ? part.roots[root] : undefined;
    if (declared === undefined) return [];
    const known = entries.get(root);
    if (known !== undefined) return known;
    const fresh = rootEntries(loro, root, declared);
    entries.set(root, fresh);
    return fresh;
  };
  // A root's map handle is looked up once per view: a query reads one key per row, 50,000 times.
  const maps = new Map<string, LoroMap>();
  const mapOf = (root: string): LoroMap => {
    const known = maps.get(root);
    if (known !== undefined) return known;
    const map = loro.getMap(root);
    maps.set(root, map);
    return map;
  };
  const declaredOf = (root: string) =>
    Object.hasOwn(part.roots, root) ? part.roots[root] : undefined;
  // A bucketed root's maps are looked up once per view, and only the buckets a read reaches.
  const buckets = new Map<string, (key: string) => unknown>();
  const bucketsOf = (root: string, declared: BucketsRoot): (key: string) => unknown => {
    const known = buckets.get(root);
    if (known !== undefined) return known;
    const reader = bucketReader(loro, root, declared);
    buckets.set(root, reader);
    return reader;
  };
  const declaredKind = (root: string) => declaredOf(root)?.kind;
  return Object.freeze({
    type: part.type,
    version: contentVersion(document),
    bothShapes,
    get: (root: string, key: string): unknown => {
      const declared = declaredOf(root);
      if (declared === undefined || declared.kind === "text") return undefined;
      if (declared.kind === "buckets") return bucketsOf(root, declared)(key);
      return mapOf(root).get(key);
    },
    page: (root: string, start: number, count: number) =>
      read(root).slice(Math.max(0, start), Math.max(0, start) + Math.max(0, count)),
    text: (root: string) => declaredKind(root) === "text" ? loro.getText(root).toString() : "",
    size: (root: string) => {
      const kind = declaredKind(root);
      if (kind === "text") return loro.getText(root).length;
      if (kind === "list" || kind === "tree") return orderedIds(loro, root).length;
      const declared = declaredOf(root);
      if (declared?.kind === "buckets") return bucketedSize(loro, root, declared);
      return kind === undefined ? 0 : loro.getMap(root).size;
    },
  });
}

/**
 * Applies one checked map or pointer `set`, answering its inverse.
 */
function applyMapSet(
  loro: LoroDoc,
  part: ContentTypePart,
  edit: ContentEdit & { operation: "set" },
) {
  const map = loro.getMap(edit.root);
  const root = part.roots[edit.root];
  const before: unknown = map.get(edit.key);
  if (edit.value === null) {
    if (before !== undefined) map.delete(edit.key);
  } else {
    const limit = root !== undefined && "maxKeys" in root ? root.maxKeys : 0;
    if (before === undefined && map.size >= limit) {
      throw new ContentEditError("too_large", `${edit.root} holds as many keys as its type allows`);
    }
    map.set(edit.key, edit.value);
  }
  return { operation: "set", root: edit.root, key: edit.key, value: before ?? null } as const;
}

/**
 * Applies one checked `set` on a bucketed root, in the bucket its key's prefix names or hashes to,
 * answering its inverse. The first write records the root's bucket count in the envelope, so a
 * key's bucket never moves.
 */
function applyBucketSet(
  loro: LoroDoc,
  root: BucketsRoot,
  edit: ContentEdit & { operation: "set" },
) {
  const meta = loro.getMap("meta");
  const countKey = bucketCountKey(edit.root);
  if (meta.get(countKey) === undefined) meta.set(countKey, bucketCount(loro, edit.root, root));
  const map = bucketOf(loro, edit.root, root, edit.key);
  const before: unknown = map.get(edit.key);
  if (edit.value === null) {
    if (before !== undefined) map.delete(edit.key);
  } else {
    // Only this bucket is counted, against the type's own cap on one bucket (ADR-0438), so the
    // first edit into a document of a million cells reads that bucket alone.
    if (before === undefined && map.size >= root.bucketKeys) {
      throw new ContentEditError("too_large", `${edit.root} holds as many keys as its type allows`);
    }
    map.set(edit.key, edit.value);
  }
  return { operation: "set", root: edit.root, key: edit.key, value: before ?? null } as const;
}

/**
 * Applies one checked edit, answering the edits that undo it.
 */
function applyOne(
  loro: LoroDoc,
  part: ContentTypePart,
  edit: ContentEdit,
): readonly ContentEdit[] {
  const root = part.roots[edit.root];
  if (root === undefined) throw new ContentEditError("undeclared_root", "an edit names no root");
  if (edit.operation === "text" && root.kind === "text") {
    return [applyText(loro.getText(edit.root), edit, root.maxLength)];
  }
  if (edit.operation === "set" && (root.kind === "map" || root.kind === "pointers")) {
    return [applyMapSet(loro, part, edit)];
  }
  if (edit.operation === "set" && root.kind === "buckets") {
    return [applyBucketSet(loro, root, edit)];
  }
  if ((root.kind === "list" || root.kind === "tree") && edit.operation !== "text") {
    return applyItemEdit(loro, root, edit);
  }
  throw new ContentEditError("wrong_root", `${edit.root} takes no ${edit.operation}`);
}

/**
 * Checks `edits` for `part` and applies them in order, answering the edits that undo all of
 * them, last first. Nothing is committed; the caller commits with its own message. An edit refused
 * as it is applied (an item that is not there, a text past its limit) puts the document back as
 * it was and is thrown, so a plan applies whole or not at all.
 */
export function applyContentEdits(
  document: CrdtDocument,
  part: ContentTypePart,
  edits: unknown,
  maxEdits: number = part.limits.maxEdits,
): readonly ContentEdit[] {
  const checked = checkContentEdits(edits, part, maxEdits);
  if (checked instanceof ContentEditError) throw checked;
  const loro = loroOf(document);
  const mark = document.mark();
  const undoing: (readonly ContentEdit[])[] = [];
  try {
    for (const edit of checked) undoing.push(applyOne(loro, part, edit));
  } catch (error) {
    // The plan applies whole or not at all: what it changed so far is put back.
    document.revertTo(mark, "content.refused");
    throw error;
  }
  // The last edit is undone first, each edit's own inverse kept in its order.
  return undoing.reverse().flat();
}

/**
 * Makes a new document of `part` at data version `version`: the envelope, then the edits its
 * `create` answers, as one commit. Given `writer`, this device's replica id, its peer carries the
 * writer's tag, as a signed vault needs of every change its chunks hold (ADR-0404 §4, #1750).
 */
export function createContentDocument(
  part: ContentTypePart,
  version: number,
  writer?: string,
): CrdtDocument {
  // Made by this device's writer, its first change is one the device's own chunk may hold (#1750).
  const document = CrdtDocument.create(writer);
  const meta = loroOf(document).getMap("meta");
  meta.set("core", CONTENT_ENVELOPE_SCHEMA);
  meta.set(contentVersionKey(version), true);
  // Each bucketed root's count is fixed when the document is made (ADR-0414 �2).
  for (const [name, root] of Object.entries(part.roots)) {
    if (root.kind === "buckets") meta.set(bucketCountKey(name), root.buckets);
  }
  applyContentEdits(document, part, part.create());
  document.commit(`content.create:${part.type}:created-at-${version}`);
  return document;
}

/**
 * The document's plain value, root by root, for a copy, an export or a plugin's reader: a map's
 * keys sorted, a text as a string, a list's and a tree's items in order.
 */
export function contentPlainValue(
  document: CrdtDocument,
  part: ContentTypePart,
): Readonly<Record<string, unknown>> {
  const view = planDocumentOf(document, part);
  const value: Record<string, unknown> = {};
  for (const [name, root] of Object.entries(part.roots)) {
    if (root.kind === "text") value[name] = view.text(name);
    else if (root.kind === "map" || root.kind === "buckets" || root.kind === "pointers") {
      value[name] = Object.fromEntries(
        view.page(name, 0, view.size(name)).map((entry) => [entry.key, entry.value]),
      );
    } else value[name] = view.page(name, 0, view.size(name));
  }
  return value;
}
