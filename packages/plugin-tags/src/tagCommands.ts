/**
 * @module
 * The tags plugin's commands (#231, ADR-0123; #987, ADR-0236): `board.tag.create`, `.rename`,
 * `.recolor` and `.remove`, which change a board's list of tags, `board.block.tag` and
 * `board.block.untag`, which put a tag on blocks and take it off, and `app.view.highlight_tags`,
 * the person's own highlight of the stickies carrying chosen tags. The edits are planned against the
 * board by `tagPlans.ts` wherever a board is planned (the board worker, the core's MCP gateway);
 * each is in the palette and in the registry the MCP gateway reads while the plugin is on. They are
 * data only, read by the core, the board worker and the page alike.
 */
import {
  type CommandPlugin,
  type EditCommand,
  FIELDS,
  list,
  MAX_STYLED_BLOCKS,
  object,
  oneOf,
  optional,
  type Schema,
  text,
  type ViewCommand,
} from "@notorious/commands";
import { BOARD_COLORS } from "@notorious/model/blocks";
import { ITEM_ID_PATTERN, TAG_NAME } from "@notorious/protocol";
import {
  newTag,
  planBlockTag,
  planBlockUntag,
  planTagRecolor,
  planTagRemove,
  planTagRename,
} from "./tagPlans.ts";

/**
 * A tag's fields as the tag commands take them (ADR-0123): its name, read in any case, and a
 * palette color.
 */
const TAG_FIELDS = Object.freeze({
  name: TAG_NAME,
  color: oneOf(BOARD_COLORS, "A palette color for the tag"),
});

/**
 * The input of `app.view.highlight_tags` (#987): the ids of the tags whose stickies stand out;
 * an empty list ends the highlight.
 */
export const TAG_HIGHLIGHT_INPUT = object({
  tags: list(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A tag's id on the board" }), {
    max: 100,
    description: "The tags to highlight, at most 100; empty ends the highlight",
  }),
});

/**
 * The blocks a tag goes on or comes off, one or many.
 */
function taggedBlocks(description: string) {
  return list(FIELDS.block, { min: 1, max: MAX_STYLED_BLOCKS, unique: true, description });
}

/**
 * One tag edit, planned against the board as it is before the run.
 */
function edit<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  plan: EditCommand<Input>["plan"],
): EditCommand<Input> {
  return { kind: "edit", name, title, description, effect: "write", input, plan };
}

/**
 * The edits to a board's list of tags.
 */
const LIST_COMMANDS: readonly EditCommand[] = [
  edit(
    "board.tag.create",
    "Create a tag",
    "Adds a tag to the board's list (#231): a name of 1 to 60 characters and a palette color " +
      "(gray when left out), to put on stickies with board.block.tag. Two tags never share a " +
      "name that reads the same, in any case or with a look-alike letter: such a name is " +
      "refused with exists. A board holds at most 2,000 tags.",
    object({ name: TAG_FIELDS.name, color: optional(TAG_FIELDS.color) }),
    (input, board) => [newTag(board, input.name, input.color ?? "gray")],
  ),
  edit(
    "board.tag.rename",
    "Rename a tag",
    "Renames the tag named `name` (in any case) to `to`; every sticky carrying it shows the new " +
      "name. Refused with missing for no such tag and exists for a name another tag has.",
    object({ name: TAG_FIELDS.name, to: TAG_FIELDS.name }),
    (input, board) => planTagRename(board, input.name, input.to),
  ),
  edit(
    "board.tag.recolor",
    "Recolor a tag",
    "Gives the tag named `name` another palette color. Refused with missing for no such tag.",
    object({ name: TAG_FIELDS.name, color: TAG_FIELDS.color }),
    (input, board) => planTagRecolor(board, input.name, input.color),
  ),
  edit(
    "board.tag.remove",
    "Remove a tag",
    "Takes the tag named `name` off the board's list and off every sticky carrying it, as one " +
      "change that one undo brings back on all of them. Refused with missing for no such tag.",
    object({ name: TAG_FIELDS.name }),
    (input, board) => planTagRemove(board, input.name),
  ),
];

/**
 * The edits that put a tag on blocks and take it off.
 */
const BLOCK_COMMANDS: readonly EditCommand[] = [
  edit(
    "board.block.tag",
    "Tag blocks",
    "Puts the tag named `name` on one sticky or many as one change, adding the tag to the " +
      "board first (in `color`, gray when left out) when no tag has that name. A sticky " +
      "carries at most 8 tags: one that already carries 8 others refuses the whole with " +
      "bad_block. Blocks that take no tags are left out; when none takes them it is refused " +
      "with bad_block. Read a board's tags with board.block.read, whose answer lists them.",
    object({
      ids: taggedBlocks("The blocks to tag"),
      name: TAG_FIELDS.name,
      color: optional(TAG_FIELDS.color),
    }),
    (input, board) => planBlockTag(board, input.ids, input.name, input.color),
  ),
  edit(
    "board.block.untag",
    "Untag blocks",
    "Takes the tag named `name` off one sticky or many as one change; the tag stays on the " +
      "board's list. Refused with missing for no such tag.",
    object({ ids: taggedBlocks("The blocks to untag"), name: TAG_FIELDS.name }),
    (input, board) => planBlockUntag(board, input.ids, input.name),
  ),
];

/**
 * `app.view.highlight_tags`, a view command run by the window that shows the board.
 */
const HIGHLIGHT_COMMAND: ViewCommand = {
  kind: "view",
  name: "app.view.highlight_tags",
  title: "Highlight stickies by tag",
  description:
    "Highlights the stickies carrying any of `tags` (tag ids, as board.tags reads them) by drawing " +
    "every other block faint, for this person's view only: nothing on the board changes and " +
    "nobody else sees it (#987). Ids that are no tag on the board are left out; an empty list, " +
    "or Escape, ends the highlight. A sticky tagged or untagged meanwhile joins or leaves it.",
  effect: "write",
  input: TAG_HIGHLIGHT_INPUT,
};

/**
 * The tag commands, in the order the palette and the tool list show them.
 */
export const TAG_COMMANDS: readonly (EditCommand | ViewCommand)[] = Object.freeze([
  ...LIST_COMMANDS,
  ...BLOCK_COMMANDS,
  HIGHLIGHT_COMMAND,
]);

/**
 * What the tags plugin hands the command registry of every process (ADR-0364).
 */
export const TAGS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "tags",
  commands: TAG_COMMANDS,
});
