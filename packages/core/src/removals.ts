/**
 * @module
 * What was deleted from a vault's home, kept so it can come back: removing a project or board
 * takes it out of the vault's tree, but its board documents stay on disk (vault-format.md), so
 * keeping the removed entries is enough to put it back. The core keeps the last removals of
 * each vault in this device's app state; a delete answers the id of the removal it kept, Undo on
 * its toast restores exactly that one however many others were made since (#1194), and Recently
 * deleted lists them all. Another device that never saw the removal cannot restore it.
 */
import type { TreeEntry } from "@notorious/model";
import {
  BOARD_ID_PATTERN,
  ENTRY_ICON_PATTERN,
  ENTRY_TONE_PATTERN,
  MAX_ENTRY_ICON,
  MAX_ENTRY_NAME,
  TREE_ENTRY_PATTERN,
} from "@notorious/protocol";
import {
  boolean,
  check,
  checkJson,
  type InferReadonly,
  list,
  nullable,
  object,
  oneOf,
  optional,
  text,
  unknownValue,
} from "@notorious/validation";
import type { RestoreEntry } from "@notorious/vault";

/**
 * The most entries one kept removal holds, so a removal always fits in app state.
 */
export const MAX_REMOVAL_ENTRIES = 300;

/**
 * A tree entry's id, as a removal keeps it.
 */
const ENTRY_ID = text({ max: 32, pattern: TREE_ENTRY_PATTERN });

/**
 * One entry a removal took, as it is put back: the vault's `RestoreEntry`.
 */
const KEPT_ENTRY = object({
  key: ENTRY_ID,
  kind: oneOf(["project", "board"]),
  name: text({ max: MAX_ENTRY_NAME }),
  parent: nullable(ENTRY_ID),
  documentId: nullable(text({ max: 26 })),
  icon: optional(nullable(text({ max: MAX_ENTRY_ICON, pattern: ENTRY_ICON_PATTERN }))),
  tone: optional(nullable(text({ max: 32, pattern: ENTRY_TONE_PATTERN }))),
  starred: optional(boolean()),
});

/**
 * One removal: what it was, when, where it sat (the project it was in, or null at the top),
 * and every entry it took with it.
 */
const REMOVAL = object({
  id: text({ max: 100 }),
  removedAt: text({ max: 64 }),
  kind: oneOf(["project", "board"]),
  name: text({ max: MAX_ENTRY_NAME }),
  parent: nullable(ENTRY_ID),
  entries: list(KEPT_ENTRY, { max: MAX_REMOVAL_ENTRIES }),
});

/**
 * One removal, typed from its schema.
 */
export type Removal = InferReadonly<typeof REMOVAL>;

/**
 * A removal as the page lists it, without its entries.
 */
export type RemovalListing = Omit<Removal, "entries"> & {
  readonly boards: number;
  /**
   * The document ids of the boards it took, for the board link cards that point at them.
   */
  readonly documents: readonly string[];
};

/**
 * The most removals kept for one vault; older ones drop off.
 */
export const MAX_REMOVALS = 20;

/**
 * The app state key a vault's removals are kept under (a setting key: letters and digits).
 */
export function removalsKey(vault: string): string {
  return `removedEntries.v${vault.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

/**
 * The entry `id` and everything inside it, parents first, as the entries to restore, or null
 * when there is no such entry or it holds more than one removal keeps.
 */
export function subtreeOf(entries: readonly TreeEntry[], id: string): RestoreEntry[] | null {
  const inside = new Set([id]);
  const taken: RestoreEntry[] = [];
  // The tree lists parents before children, so one pass collects the whole subtree.
  for (const entry of entries) {
    if (entry.id !== id && (entry.parent === null || !inside.has(entry.parent))) continue;
    inside.add(entry.id);
    taken.push({
      key: entry.id,
      kind: entry.kind,
      name: entry.name,
      parent: entry.id === id ? null : entry.parent,
      documentId: entry.documentId,
      ...((entry.icon ?? null) === null && (entry.tone ?? null) === null
        ? {}
        : { icon: entry.icon ?? null, tone: entry.tone ?? null }),
      ...(entry.starred === true ? { starred: true } : {}),
    });
  }
  return taken.length === 0 || taken.length > MAX_REMOVAL_ENTRIES ? null : taken;
}

/**
 * The kept removals, read defensively: anything malformed is dropped.
 */
export function readRemovals(value: unknown): Removal[] {
  if (typeof value !== "string" || value.length > 60_000) return [];
  // Text that is not JSON reads as nothing kept.
  const json = checkJson(unknownValue(), value);
  if (!json.ok) return [];
  const parsed = json.value;
  if (!Array.isArray(parsed)) return [];
  // Each removal is read on its own, so one malformed removal drops only itself.
  return parsed.flatMap((item) => {
    const removal = check(REMOVAL, item);
    return removal.ok ? [removal.value] : [];
  }).slice(0, MAX_REMOVALS);
}

/**
 * The removals with `removal` first, the oldest dropped past MAX_REMOVALS and while they no
 * longer fit in one app state value.
 */
export function withRemoval(removals: readonly Removal[], removal: Removal): Removal[] {
  const kept = [removal, ...removals].slice(0, MAX_REMOVALS);
  while (kept.length > 1 && JSON.stringify(kept).length > 60_000) kept.pop();
  return kept;
}

/**
 * The listing of a removal for the page.
 */
export function listing(removal: Removal): RemovalListing {
  const { entries, ...rest } = removal;
  const boards = entries.filter((entry) => entry.kind === "board");
  // Only a document id the page can read is listed; a kept entry from an older build may not be.
  const documents = boards.flatMap((entry) =>
    entry.documentId !== null && BOARD_ID_PATTERN.test(entry.documentId) ? [entry.documentId] : []
  );
  return { ...rest, boards: boards.length, documents };
}
