/**
 * @module
 * The layers plugin's commands (#135, #140, ADR-0134): `board.layer.add`, `.rename`, `.arrange`,
 * `.set_hidden`, `.set_locked` and `.remove`, which change a board's layers, and
 * `board.block.move_to_layer`, which puts blocks on one; then the person's own `app.layers.toggle`
 * (the Layers panel), `app.layers.set_active` (the layer their new blocks go on) and
 * `app.selection.move_to_layer`. The edits are planned against the board by `layerPlans.ts`
 * wherever a board is planned (the board worker, the core's MCP gateway); each is in the palette
 * and in the registry the MCP gateway reads while the plugin is on. They are data only, read by
 * the core, the board worker and the page alike (ADR-0377).
 */
import {
  boolean,
  type CommandPlugin,
  type EditCommand,
  FIELDS,
  list,
  MAX_STYLED_BLOCKS,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  SHOWN_INPUT,
  type ViewCommand,
} from "@notorious/commands";
import { ARRANGE_TARGETS } from "@notorious/model/blocks";
import { LAYER_NAME, MAX_LAYERS } from "@notorious/protocol";
import {
  newLayer,
  planLayerArrange,
  planLayerHidden,
  planLayerLocked,
  planLayerRemove,
  planLayerRename,
  planMoveToLayer,
} from "./layerPlans.ts";

/**
 * The input of `app.selection.move_to_layer` and `app.layers.set_active`: a layer by its name.
 */
export const LAYER_INPUT = object({ layer: LAYER_NAME });

/**
 * One layer edit, planned against the board as it is before the run.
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
 * One of the person's own layer commands, run by the window that shows the board.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
): ViewCommand<Input> {
  return { kind: "view", name, title, description, effect: "write", input };
}

/**
 * The edits that add, rename and arrange a layer.
 */
const LIST_COMMANDS: readonly EditCommand[] = [
  edit(
    "board.layer.add",
    "Add a layer",
    "Adds a layer at the top of the board's layers (#135), shown and unlocked, named `name` " +
      "(1 to 100 characters). Put blocks on it with board.block.move_to_layer. Two layers never " +
      "share a name that reads the same, in any case or with a look-alike letter: such a name " +
      "is refused with exists. A board holds at most 200 layers, Default counted. Read a " +
      "board's layers with board.block.read, whose answer lists them from the bottom up.",
    object({ name: LAYER_NAME }),
    (input, board) => [newLayer(board, input.name)],
  ),
  edit(
    "board.layer.rename",
    "Rename a layer",
    "Renames the layer named `name` (in any case) to `to`. Default can be renamed too. Refused " +
      "with missing for no such layer and exists for a name another layer has.",
    object({ name: LAYER_NAME, to: LAYER_NAME }),
    (input, board) => planLayerRename(board, input.name, input.to),
  ),
  edit(
    "board.layer.arrange",
    "Arrange a layer",
    "Moves the layer named `name` among the board's layers: `to` front, back, forward or " +
      "backward, or `place` counted from the bottom (0). Everything on a higher layer draws " +
      "over everything on a lower one, whatever their own order. Give `to` or `place`.",
    object({
      name: LAYER_NAME,
      to: optional(
        oneOf(ARRANGE_TARGETS, "Where the layer goes: front, back, forward or backward"),
      ),
      place: optional(
        number({
          min: 0,
          max: MAX_LAYERS - 1,
          whole: true,
          description: "Its place from the bottom, 0 for the lowest",
        }),
      ),
    }),
    (input, board) => planLayerArrange(board, input.name, input),
  ),
];

/**
 * The edits that hide, lock and remove a layer, and put blocks on one.
 */
const STATE_COMMANDS: readonly EditCommand[] = [
  edit(
    "board.layer.set_hidden",
    "Hide or show a layer",
    "Hides the layer named `name` for everyone, or with `hidden` false shows it again. The " +
      "blocks on a hidden layer are not drawn, picked or selected, and stay in every export. " +
      "Default is always shown: hiding it is refused with invalid.",
    object({ name: LAYER_NAME, hidden: boolean() }),
    (input, board) => planLayerHidden(board, input.name, input.hidden),
  ),
  edit(
    "board.layer.set_locked",
    "Lock or unlock a layer",
    "Locks the layer named `name` for everyone, or with `locked` false unlocks it. Every block " +
      "on a locked layer is refused any change with locked_block, as a locked block is, and no " +
      "block can be put on it. Default is never locked: locking it is refused with invalid.",
    object({ name: LAYER_NAME, locked: boolean() }),
    (input, board) => planLayerLocked(board, input.name, input.locked),
  ),
  edit(
    "board.layer.remove",
    "Remove a layer",
    "Takes the layer named `name` off the board; the blocks on it go on Default, and one undo " +
      "puts the layer and every block back. Default cannot be removed (invalid).",
    object({ name: LAYER_NAME }),
    (input, board) => planLayerRemove(board, input.name),
  ),
  edit(
    "board.block.move_to_layer",
    "Move blocks to a layer",
    "Puts one block or many on the layer named `layer`, each with everything it holds, as one " +
      "change, adding the layer at the top first when no layer has that name. A block in a " +
      "frame or a group is on its outermost holder's layer whatever it names, so move the " +
      "frame or the group. Refused with missing for no such block, and locked_block when " +
      "either layer is locked.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_STYLED_BLOCKS,
        unique: true,
        description: "The blocks to move",
      }),
      layer: LAYER_NAME,
    }),
    (input, board) => planMoveToLayer(board, input.ids, input.layer),
  ),
];

/**
 * The person's own layer commands, which change only their screen of the board or run the edits
 * above on their selection.
 */
const VIEW_COMMANDS: readonly ViewCommand[] = [
  view(
    "app.selection.move_to_layer",
    "Move to layer",
    "Puts the selected blocks, and everything they hold, on the layer with that name with " +
      "board.block.move_to_layer, adding the layer at the top first when none has the name.",
    LAYER_INPUT,
  ),
  view(
    "app.layers.toggle",
    "Show or hide layers",
    "Opens the Layers panel docked at the right of the board, or closes it.",
    SHOWN_INPUT,
  ),
  view(
    "app.layers.set_active",
    "Choose the active layer",
    "Makes the layer with that name the one new blocks this person adds go on, for this board " +
      "until it is closed; not saved, and no one else's changes.",
    LAYER_INPUT,
  ),
];

/**
 * The layer commands, in the order the palette and the tool list show them.
 */
export const LAYER_COMMANDS: readonly (EditCommand | ViewCommand)[] = Object.freeze([
  ...LIST_COMMANDS,
  ...STATE_COMMANDS,
  ...VIEW_COMMANDS,
]);

/**
 * What the layers plugin hands the command registry of every process (ADR-0364).
 */
export const LAYERS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "layers",
  commands: LAYER_COMMANDS,
});
