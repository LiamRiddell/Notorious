/**
 * @module
 * How a board keeps its tags (#231, ADR-0123). The board's tags live in the document's `tags` root
 * map, one entry per tag id holding `{ name, color }`, so two people adding tags at once both keep
 * theirs and a rename or a recolor of one tag settles on one value everywhere. A block carries a
 * tag as its own key, `tag.<id>` set to true, so two people tagging one sticky at once both keep
 * their tag. A block's key naming a tag the board no longer has reads as nothing, which keeps a tag
 * removed while someone applied it from showing on any replica, and an undo of the removal brings
 * every chip back.
 *
 * ```mermaid
 * flowchart LR
 *   ROOT["tags root map: id to name and color"] --> READ["readTags: checked and in name order"]
 *   BLOCK["block map: tag.id = true"] --> CARRIED["tagsOfBlock: the board's, first eight"]
 *   READ --> CARRIED
 * ```
 */
import type { LoroDoc, LoroMap } from "loro-crdt";
import { hasRoot } from "./crdt.ts";
import { byTagName, MAX_BLOCK_TAGS, TAG, type Tag, TAG_ID } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { isBoardColor } from "./palette.ts";

/**
 * The name of the document's root map that holds the board's tags.
 */
export const TAGS_ROOT = "tags";

/**
 * The prefix of a block's key for each tag it carries.
 */
export const TAG_KEY_PREFIX = "tag.";

/**
 * A block's key for tag `id`.
 */
export function tagKey(id: string): string {
  return `${TAG_KEY_PREFIX}${id}`;
}

/**
 * One stored tag, read leniently: an entry that is not a name and a palette color reads as none.
 */
export function readTag(id: string, value: unknown): Tag | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const read = check(TAG, {
    id,
    name: Reflect.get(value, "name"),
    color: Reflect.get(value, "color"),
  });
  if (!read.ok || !isBoardColor(read.value.color)) return undefined;
  return read.value;
}

/**
 * Every tag a `tags` root map holds, checked, in name order unless `sorted` is false. Read entry by
 * entry, so an id such as `__proto__` stays an ordinary key.
 */
export function readTags(root: LoroMap, sorted = true): Tag[] {
  const tags: Tag[] = [];
  for (const id of root.keys()) {
    const tag = readTag(id, root.get(id));
    if (tag !== undefined) tags.push(tag);
  }
  return sorted ? tags.sort(byTagName) : tags;
}

/**
 * The ids of the tags a block's stored value carries: every `tag.<id>` key set to true whose id is
 * an id, in key order. Which of them the board still has is the board's question.
 */
export function storedTagsOf(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return [];
  const ids: string[] = [];
  for (const key of Object.keys(value)) {
    if (!key.startsWith(TAG_KEY_PREFIX) || Reflect.get(value, key) !== true) continue;
    const id = key.slice(TAG_KEY_PREFIX.length);
    if (check(TAG_ID, id).ok) ids.push(id);
  }
  return ids;
}

/**
 * The tags a block carries, from the ids it stores and the board's tags in order: only the tags
 * the board has, in its order, and at most MAX_BLOCK_TAGS (two people tagging at once can store
 * more; every replica keeps the same first eight).
 */
export function tagsOfBlock(stored: readonly string[], board: readonly Tag[]): string[] {
  if (stored.length === 0) return [];
  const carried = new Set(stored);
  return board.filter((tag) => carried.has(tag.id)).slice(0, MAX_BLOCK_TAGS).map((tag) => tag.id);
}

/**
 * A block with the tags it carries (`tagsOfBlock`), the field left out when it carries none: how
 * the board reads a block, and how its history reads one at each point (ADR-0175), so a replay
 * shows the chips the board showed then.
 */
export function withCarriedTags<Shape extends { readonly tags?: readonly string[] }>(
  block: Shape,
  stored: readonly string[],
  board: readonly Tag[],
): Shape {
  const carried = tagsOfBlock(stored, board);
  return carried.length === 0 ? block : { ...block, tags: carried };
}

/**
 * The board's tags as a document's `tags` root map holds them, in name order: none when the
 * document has no such map. The map is asked for only when it is there, since Loro records a root
 * map once it is asked for and a read must never change a document.
 */
export function documentTags(document: LoroDoc): Tag[] {
  return hasRoot(document, TAGS_ROOT) ? readTags(document.getMap(TAGS_ROOT)) : [];
}
