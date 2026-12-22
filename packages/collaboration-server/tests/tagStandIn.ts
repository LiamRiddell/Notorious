/**
 * @module
 * A stand-in for the tags plugin's `board.block.tag` (ADR-0364), for the tests of what the server
 * plans that names it, such as a discard's further run. The server plans whatever commands its
 * registry holds and imports no plugin package, so these tests hand it this one: it puts the tag
 * named `name` on each block of `ids` that does not carry it, and refuses a name no tag has. The
 * real command, with its look-alike names and limits, is tested in
 * `apps/desktop/plugins/tests/tagCommands.test.ts`.
 */
import {
  CommandError,
  type CommandPlugin,
  type EditCommand,
  list,
  object,
  text,
} from "@notorious/commands";
import { tagNamed } from "@notorious/protocol";

/**
 * The stand-in's input: the blocks and the tag's name.
 */
const INPUT = object({
  ids: list(text({ max: 64, description: "A block id" }), { min: 1, max: 500 }),
  name: text({ max: 60, description: "A tag's name" }),
});

/**
 * `board.block.tag`, planned the plain way.
 */
const BLOCK_TAG: EditCommand<{ ids: string[]; name: string }> = {
  kind: "edit",
  name: "board.block.tag",
  title: "Tag blocks",
  description: "A stand-in for the tags plugin's command.",
  effect: "write",
  input: INPUT,
  plan: (input, board) => {
    const tag = tagNamed(board.tags(), input.name);
    if (tag === undefined) throw new CommandError("missing", `no tag is named ${input.name}`);
    return input.ids
      .filter((id) => board.carriesTag(id, tag.id) !== true)
      .map((id) => ({ action: "blockTag", id, tag: tag.id, on: true }));
  },
};

/**
 * The stand-in as the tags plugin would hand it in.
 */
export const TAG_STAND_IN: CommandPlugin = Object.freeze({
  plugin: "tags",
  commands: Object.freeze([BLOCK_TAG]),
});
