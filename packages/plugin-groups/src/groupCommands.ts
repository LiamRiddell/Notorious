/**
 * @module
 * Every command of the groups plugin (#188, ADR-0126, ADR-0392), as it hands them to the command
 * registry of every process: its edits, `board.block.group` and `board.block.ungroup`, planned
 * wherever a board is planned (the board worker, the core's MCP gateway), and its view commands,
 * `app.selection.group` (Ctrl+G) and `app.selection.ungroup` (Ctrl+Shift+G), which the page runs on
 * the selection (`groupHandlers.ts`). They are data only, read by the core, the board worker and
 * the page alike, and in the registry the MCP gateway reads while the plugin is on.
 *
 * What a group is and what it holds (its definition, membership, a move or resize reaching its
 * members, fitting its box after every change and dissolving one left with a single member) is the
 * core's, kept with the plugin off.
 */
import {
  type Command,
  type CommandPlugin,
  type EditCommand,
  FIELDS,
  type KeyBinding,
  list,
  object,
  optional,
  type Schema,
  type ViewCommand,
} from "@notorious/commands";
import { MAX_GROUP_MEMBERS } from "@notorious/model/blocks";
import { planGroup, planUngroup } from "./groupPlans.ts";

/**
 * One group edit, planned against the board as it is before the run.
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
 * Builds a view command from its parts.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[],
): ViewCommand<Input> {
  return { kind: "view", name, title, description, effect: "write", input, keys };
}

/**
 * The group edits, in the order the board's table listed them.
 */
const GROUP_EDITS: readonly EditCommand[] = [
  edit(
    "board.block.group",
    "Group blocks",
    "Groups two or more blocks that share one frame, or none, as one change and one undo step: a " +
      "group is added around them, with no content of its own, and each becomes its member. The " +
      "members are put in one run of the stacking order where the topmost of them was, keeping " +
      "their order. A click on a member selects the group, and the members move, resize and " +
      "arrange as one; a group may be a member of another, at most 32 deep. The group's box is " +
      "always its members' bounds, and a group left with fewer than two members goes. The new " +
      "group's id is `id`, or a new one, and the answer names it in `created`. Refused whole with " +
      "invalid for fewer than two blocks, a frame, or blocks in different frames; missing for a " +
      "block that is not there; and locked_block or locked when a block is locked in place or " +
      "held by someone else.",
    object({
      blocks: list(FIELDS.block, {
        min: 2,
        max: MAX_GROUP_MEMBERS,
        unique: true,
        description: "The blocks to group",
      }),
      id: optional(FIELDS.block),
    }),
    (input, board) => planGroup(input, board),
  ),
  edit(
    "board.block.ungroup",
    "Ungroup blocks",
    "Removes groups one level, as one change and one undo step: each group's members go to the " +
      "group's own frame or group, or to the board, where they are and as they stack. A group " +
      "inside a group stays a group. Refused whole with missing for a block that is not there, " +
      "bad_block for one that is not a group, and locked_block or locked when a group is locked " +
      "in place or held by someone else.",
    object({
      groups: list(FIELDS.block, {
        min: 1,
        max: MAX_GROUP_MEMBERS,
        unique: true,
        description: "The groups",
      }),
    }),
    (input, board) => planUngroup(board, input.groups),
  ),
];

/**
 * The view commands, which take no input.
 */
const NOTHING = object({});

/**
 * The group view commands, in the order the palette shows them.
 */
const GROUP_VIEWS: readonly ViewCommand[] = [
  view(
    "app.selection.group",
    "Group",
    "Groups the selected blocks with board.block.group, so they select, move, resize and stack " +
      "as one, then selects the group. Says why and does nothing when a selected block is a " +
      "frame or locked in place, or the blocks sit in different frames; does nothing for fewer " +
      "than two blocks. The key applies everywhere, so it never opens the webview's find.",
    NOTHING,
    [{ keys: "Ctrl+G", when: "always" }],
  ),
  view(
    "app.selection.ungroup",
    "Ungroup",
    "Takes the selected groups apart one level with board.block.ungroup, every block staying " +
      "where it is, then selects what they held beside the rest of the selection. Does nothing " +
      "when no group is selected.",
    NOTHING,
    [{ keys: "Ctrl+Shift+G", when: "selection" }],
  ),
];

/**
 * The groups commands, edits first, then the view commands.
 */
export const GROUP_COMMAND_LIST: readonly Command[] = Object.freeze([
  ...GROUP_EDITS,
  ...GROUP_VIEWS,
]);

/**
 * The groups plugin's commands, as the core's registry, the board worker and the page take them.
 */
export const GROUPS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "groups",
  commands: GROUP_COMMAND_LIST,
});
