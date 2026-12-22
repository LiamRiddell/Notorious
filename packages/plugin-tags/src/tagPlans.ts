/**
 * @module
 * How the tag commands plan against a board (#231, ADR-0123). Every command names tags by their
 * name, read in any case and with any look-alike letter as the tag that has it, so a person and an
 * agent name tags the same way and neither needs a tag's id. `board.tag.create` adds a tag,
 * `.rename` and `.recolor` change one, and `.remove` takes one off the board (the blocks carrying
 * it read as without it; an undo brings it back on all of them). `board.block.tag` puts a tag on
 * blocks, adding it to the board first when no tag has its name, and `board.block.untag` takes it
 * off; blocks of a kind that takes no tags are left out, and the whole is refused when none takes
 * them.
 *
 * ```mermaid
 * flowchart LR
 *   NAME["A tag's name"] --> FIND{"A tag reads as it?"}
 *   FIND -->|"yes"| TAG["That tag"]
 *   FIND -->|"no, tagging"| NEW["A new tag edit first"]
 *   FIND -->|"no, anything else"| REFUSE["Refused: missing"]
 *   TAG --> EDITS["tag, tagRemove or blockTag edits"]
 *   NEW --> EDITS
 * ```
 */
import { CommandError, type PlanBoard as Board } from "@notorious/commands";
import { blockDefinition, type BoardColor } from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import {
  type BoardOperation,
  MAX_BLOCK_TAGS,
  MAX_BOARD_TAGS,
  type Tag,
  tagNamed,
} from "@notorious/protocol";

/**
 * The color a tag takes when none is given: gray, which reads on every sticky color.
 */
export const DEFAULT_TAG_COLOR: BoardColor = "gray";

/**
 * The tag on `board` named `name`, refused with `missing` when there is none.
 */
function tagOf(board: Board, name: string): Tag {
  const tag = tagNamed(board.tags(), name);
  if (tag === undefined) throw new CommandError("missing", `no tag is named ${name}`);
  return tag;
}

/**
 * Refuses a name another tag than `except` reads as, with `exists` naming that tag.
 */
function refuseTaken(board: Board, name: string, except?: string): void {
  const same = tagNamed(board.tags(), name, except);
  if (same !== undefined) throw new CommandError("exists", `a tag named ${same.name} exists`);
}

/**
 * The edit that adds a tag named `name` in `color` under a new id. Refused with `exists` for a
 * name a tag reads as, and `too_large` when the board holds as many tags as it may.
 */
export function newTag(board: Board, name: string, color: BoardColor): BoardOperation {
  refuseTaken(board, name);
  const tags = board.tags();
  if (tags.length >= MAX_BOARD_TAGS) {
    throw new CommandError("too_large", `a board holds at most ${MAX_BOARD_TAGS} tags`);
  }
  const ids = new Set(tags.map((tag) => tag.id));
  const id = newCopyId("t", (one) => ids.has(one) || board.tag(one) !== undefined);
  return { action: "tag", tag: { id, name, color } };
}

/**
 * The edit that renames the tag named `name` to `to`; nothing when it is already named that.
 */
export function planTagRename(board: Board, name: string, to: string): BoardOperation[] {
  const tag = tagOf(board, name);
  refuseTaken(board, to, tag.id);
  return tag.name === to ? [] : [{ action: "tag", tag: { ...tag, name: to } }];
}

/**
 * The edit that gives the tag named `name` the color `color`; nothing when it has it.
 */
export function planTagRecolor(board: Board, name: string, color: BoardColor): BoardOperation[] {
  const tag = tagOf(board, name);
  return tag.color === color ? [] : [{ action: "tag", tag: { ...tag, color } }];
}

/**
 * The edit that takes the tag named `name` off the board.
 */
export function planTagRemove(board: Board, name: string): BoardOperation[] {
  return [{ action: "tagRemove", id: tagOf(board, name).id }];
}

/**
 * The blocks of `ids` that take tags, refused with `missing` for a block that is not there and
 * `bad_block` when none takes tags.
 */
function taggable(board: Board, ids: readonly string[]): string[] {
  const kept: string[] = [];
  let other: string | undefined;
  for (const id of ids) {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    if (blockDefinition(block.kind)?.fields.tags === true) kept.push(id);
    else other ??= blockDefinition(block.kind)?.noun.indefinite ?? "this block";
  }
  if (kept.length === 0) throw new CommandError("bad_block", `ids: ${other ?? "it"} takes no tags`);
  return kept;
}

/**
 * The edits that put the tag named `name` on every block of `ids` that takes tags, adding the tag
 * in `color` first when no tag has its name. A block already carrying it is left as it is, and one
 * carrying MAX_BLOCK_TAGS others refuses the whole with `bad_block`.
 */
export function planBlockTag(
  board: Board,
  ids: readonly string[],
  name: string,
  color: BoardColor = DEFAULT_TAG_COLOR,
): BoardOperation[] {
  const blocks = taggable(board, ids);
  const known = tagNamed(board.tags(), name);
  const added = known === undefined ? newTag(board, name, color) : undefined;
  const tag = known?.id ?? (added?.action === "tag" ? added.tag.id : "");
  const edits: BoardOperation[] = added === undefined ? [] : [added];
  for (const id of blocks) {
    const carried = board.block(id)?.tags ?? [];
    if (carried.includes(tag)) continue;
    if (carried.length >= MAX_BLOCK_TAGS) {
      throw new CommandError("bad_block", `block ${id} carries ${MAX_BLOCK_TAGS} tags already`);
    }
    edits.push({ action: "blockTag", id, tag, on: true });
  }
  return edits;
}

/**
 * The edits that take the tag named `name` off every block of `ids` carrying it.
 */
export function planBlockUntag(
  board: Board,
  ids: readonly string[],
  name: string,
): BoardOperation[] {
  const tag = tagOf(board, name);
  return taggable(board, ids)
    .filter((id) => board.carriesTag(id, tag.id) === true)
    .map((id) => ({ action: "blockTag", id, tag: tag.id, on: false }));
}
