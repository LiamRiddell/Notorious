/**
 * @module
 * Tags on the fake board (#231, ADR-0123), as the core plans them: `board.tag.create`, `.rename`,
 * `.recolor` and `.remove` change the board's list by a tag's name, read in any case and with any
 * look-alike letter; `board.block.tag` puts a tag on every selected block that takes tags, adding
 * it first when no tag has the name, and `board.block.untag` takes it off. A block carries at most
 * eight, and a name is taken once.
 *
 * The boundary: a removed tag stays in the blocks' lists, as the core keeps its keys, and the page
 * shows only the tags the board has, so it reads as gone; the fake board keeps no undo step for a
 * tag's own edits (the core does, tested in the collaboration server).
 *
 * ```mermaid
 * flowchart LR
 *   CALL["board.tag.* or board.block.tag / untag"] --> NAME{"A tag has the name?"}
 *   NAME -->|"no, tagging"| ADD["Added to the list"]
 *   NAME -->|"no, anything else"| REFUSE["Refused"]
 *   NAME -->|"yes"| EDIT["The list or the blocks changed in the draft"]
 *   ADD --> EDIT
 *   EDIT --> PATCH["The patch carries the tags and the blocks carrying them"]
 * ```
 */
import type { SceneBlock } from "@notorious/canvas";
import { blockDefinition, isBoardColor } from "@notorious/model/blocks";
import { check } from "@notorious/validation";
import { MAX_BLOCK_TAGS, MAX_BOARD_TAGS, type Tag, TAG_NAME, tagNamed } from "@notorious/protocol";

/**
 * The board's tags as a run changes them, and whether it changed them.
 */
export interface DraftTags {
  list: readonly Tag[];
  changed: boolean;
}

/**
 * What a tag command reads and changes of a draft.
 */
export interface TagDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly changedBlocks: Set<string>;
  readonly tags?: DraftTags;
}

/**
 * The tag named `name`, or why there is none.
 */
function named(tags: DraftTags, name: unknown): Tag | string {
  if (typeof name !== "string") return "not a tag name";
  return tagNamed(tags.list, name) ?? `no tag is named ${name}`;
}

/**
 * Puts `tag` in the list, in place of the tag with its id or at its end.
 */
function put(tags: DraftTags, tag: Tag): void {
  const known = tags.list.some((one) => one.id === tag.id);
  tags.list = known ? tags.list.map((one) => one.id === tag.id ? tag : one) : [...tags.list, tag];
  tags.changed = true;
}

/**
 * Adds a tag named `name` in `color`, answering it, or why it is refused.
 */
function addTag(tags: DraftTags, name: unknown, color: unknown): Tag | string {
  if (!check(TAG_NAME, name).ok || typeof name !== "string") {
    return "not a tag name";
  }
  if (tagNamed(tags.list, name) !== undefined) return "exists";
  if (tags.list.length >= MAX_BOARD_TAGS) return "too many tags";
  const chosen = color ?? "gray";
  if (!isBoardColor(chosen)) return "not a palette color";
  const tag = {
    id: `t${tags.list.length + 1}-${Date.now().toString(36)}`,
    name,
    color: chosen,
  };
  put(tags, tag);
  return tag;
}

/**
 * Puts tag `tag` on, or takes it off, every block of `ids` that takes tags; refused when one is
 * missing, none takes tags, or one would carry a ninth.
 */
function tagBlocks(
  draft: TagDraft,
  ids: unknown,
  tag: string,
  on: boolean,
): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return "not ids";
  const blocks: SceneBlock[] = [];
  for (const id of ids) {
    const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
    if (block === undefined) return "no such block";
    if (blockDefinition(block.kind)?.fields.tags === true) blocks.push(block);
  }
  if (blocks.length === 0) return "bad_block";
  for (const block of blocks) {
    const carried = block.tags ?? [];
    const has = carried.includes(tag);
    if (has === on) continue;
    if (on && carried.length >= MAX_BLOCK_TAGS) return "bad_block";
    const next = on ? [...carried, tag] : carried.filter((one) => one !== tag);
    const { tags: _tags, ...rest } = block;
    draft.blocks.set(
      block.id,
      next.length === 0 ? rest : { ...rest, tags: next },
    );
    draft.changedBlocks.add(block.id);
  }
  return undefined;
}

/**
 * Runs one tag command on the draft: undefined when applied, why when refused, null when the
 * command is not a tag command.
 */
export function tagInDraft(
  draft: TagDraft,
  command: string,
  input: Readonly<Record<string, unknown>>,
): string | undefined | null {
  if (
    !command.startsWith("board.tag.") && command !== "board.block.tag" &&
    command !== "board.block.untag"
  ) return null;
  const tags = draft.tags;
  if (tags === undefined) return "no tags";
  // Each command reads its input as the core does; a refusal leaves the draft as it was.
  switch (command) {
    case "board.tag.create": {
      const added = addTag(tags, input["name"], input["color"]);
      return typeof added === "string" ? added : undefined;
    }
    case "board.tag.rename": {
      const tag = named(tags, input["name"]);
      const to = input["to"];
      if (typeof tag === "string") return tag;
      if (!check(TAG_NAME, to).ok || typeof to !== "string") {
        return "not a tag name";
      }
      if (tagNamed(tags.list, to, tag.id) !== undefined) return "exists";
      put(tags, { ...tag, name: to });
      return undefined;
    }
    case "board.tag.recolor": {
      const tag = named(tags, input["name"]);
      const color = input["color"];
      if (typeof tag === "string") return tag;
      if (!isBoardColor(color)) return "not a palette color";
      put(tags, { ...tag, color });
      return undefined;
    }
    case "board.tag.remove": {
      const tag = named(tags, input["name"]);
      if (typeof tag === "string") return tag;
      tags.list = tags.list.filter((one) => one.id !== tag.id);
      tags.changed = true;
      return undefined;
    }
    case "board.block.tag": {
      const known = tagNamed(tags.list, String(input["name"]));
      const tag = known ?? addTag(tags, input["name"], input["color"]);
      if (typeof tag === "string") return tag;
      return tagBlocks(draft, input["ids"], tag.id, true);
    }
    case "board.block.untag": {
      const tag = named(tags, input["name"]);
      if (typeof tag === "string") return tag;
      return tagBlocks(draft, input["ids"], tag.id, false);
    }
    default:
      return "not a tag command";
  }
}
