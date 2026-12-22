/**
 * @module
 * The selection commands (#50, ADR-0101): setting, adding to, taking from, clearing, selecting
 * everything in, selecting an area (#162) or a lasso's loop (#169) and filtering by kind (#56) the
 * caller's own selection
 * on a board. The person's keys, menus and toolbar run them through the page, and an agent's
 * tools through the board actor, so a person and an agent select the same blocks for the same
 * input. A command only ever changes the selection of the
 * session that runs it. What each selects is planned in selectionPlans.ts.
 */
import { AREA_MODES, LASSO_LIMIT, MAX_LASSO_POINTS } from "@notorious/model/blocks";
import { ITEM_ID_PATTERN, MAX_LOCK_BLOCKS } from "@notorious/protocol";
import type { KeyBinding } from "./keyBindings.ts";
import { PRESENCE_COMMANDS } from "./presenceCommands.ts";
import type { SelectionCommand } from "./registry.ts";
import {
  boolean,
  InputError,
  list,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
} from "./schema.ts";
import {
  FILTER_KINDS,
  LASSO_CHANGES,
  planAdd,
  planAll,
  planArea,
  planFilter,
  planInvert,
  planLasso,
  planRemove,
  planSet,
  type SelectionPlan,
  type SelectionSource,
} from "./selectionPlans.ts";
import { planSimilar, SIMILAR_TRAITS } from "./selectionSimilar.ts";
import {
  planChildren,
  planNearest,
  planParent,
  planStep,
  planWalk,
  STEP_DIRECTIONS,
  WALK_ALONG,
  WALK_DIRECTIONS,
} from "./selectionSteps.ts";

/**
 * The most blocks and connectors one selection command names: as many as a selection the board's
 * presence carries.
 */
export const MAX_SELECTION_IDS = MAX_LOCK_BLOCKS;

/**
 * The ids a selection command names: blocks and connectors, up to MAX_SELECTION_IDS. An id named
 * twice counts once.
 */
const IDS = list(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block or connector" }), {
  max: MAX_SELECTION_IDS,
  description: `Block and connector ids, at most ${MAX_SELECTION_IDS}`,
});

/**
 * The input of `board.selection.set`, `.add` and `.remove`.
 */
export const SELECTION_IDS_INPUT = object({ ids: IDS });

/**
 * The input of `board.selection.all`: a frame to select inside, or none for the whole board.
 */
export const SELECTION_ALL_INPUT = object({
  scope: optional(text({
    max: 64,
    pattern: ITEM_ID_PATTERN,
    description: "A frame's id: select only what it holds",
  })),
  whole: optional(boolean("Select the whole board, whatever is selected now")),
});

/**
 * The input of `board.selection.similar` (#61): what to match on, kind and color by default for
 * kinds that take a fill.
 */
export const SELECTION_SIMILAR_INPUT = object({
  by: optional(list(
    oneOf(SIMILAR_TRAITS, "kind or color"),
    { max: 2, description: "What to match: kind, color, or both" },
  )),
});

/**
 * The input of `board.selection.filter`: the kind to keep, a block kind or `connector`, or the id
 * of a tag whose blocks to keep (#231).
 */
export const SELECTION_FILTER_INPUT = object({
  kind: optional(oneOf(FILTER_KINDS, "The kind to keep: a block kind, or connector for lines")),
  tag: optional(
    text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A tag's id: keep its blocks" }),
  ),
});

/**
 * What `board.selection.filter` keeps: one kind or one tag, never both or neither, refused by
 * name otherwise.
 */
function filterKeep(input: {
  readonly kind?: string | undefined;
  readonly tag?: string | undefined;
}): { readonly kind: string } | { readonly tag: string } {
  if (input.kind !== undefined && input.tag === undefined) return { kind: input.kind };
  if (input.tag !== undefined && input.kind === undefined) return { tag: input.tag };
  throw new InputError("input", "give either kind or tag");
}

/**
 * The input of `board.selection.area` (#162): a rectangle on the board, how it takes blocks, and
 * whether what it takes is added to the selection.
 */
export const SELECTION_AREA_INPUT = object({
  x: number({ min: -1e9, max: 1e9, description: "The rectangle's left edge, in board units" }),
  y: number({ min: -1e9, max: 1e9, description: "The rectangle's top edge, in board units" }),
  w: number({ min: 0, max: 2e9, description: "The rectangle's width, in board units" }),
  h: number({ min: 0, max: 2e9, description: "The rectangle's height, in board units" }),
  mode: oneOf(
    AREA_MODES,
    "touch takes what the rectangle touches and frames it holds whole; precise takes only " +
      "blocks at least 90 percent inside",
  ),
  add: optional(boolean("Add what it takes to your selection")),
});

/**
 * One point of a lasso's loop, in board units.
 */
const LASSO_POINT = object({
  x: number({ min: -LASSO_LIMIT, max: LASSO_LIMIT, description: "Across, in board units" }),
  y: number({ min: -LASSO_LIMIT, max: LASSO_LIMIT, description: "Down, in board units" }),
});

/**
 * The input of `board.selection.lasso` (#169): the loop's points in the order drawn, closed from
 * the last back to the first, and how what it holds changes the selection.
 */
export const SELECTION_LASSO_INPUT = object({
  points: list(LASSO_POINT, {
    max: MAX_LASSO_POINTS,
    description:
      `The loop's points in the order drawn, each { x, y } in board units, at most ${MAX_LASSO_POINTS}`,
  }),
  change: optional(oneOf(
    LASSO_CHANGES,
    "replace makes your selection what the loop holds (the default), add adds it, remove takes " +
      "it away",
  )),
});

/**
 * An input with no fields.
 */
const NOTHING = object({});

/**
 * Ctrl with an arrow (Cmd on macOS) selects the nearest block that way.
 */
function nearestKeys(): KeyBinding[] {
  const arrows = { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown" };
  return STEP_DIRECTIONS.map((direction) => ({
    keys: `Ctrl+${arrows[direction]}`,
    when: "board",
    input: { direction },
  }));
}

/**
 * The input of `board.selection.nearest` (#190): the direction to look in, and whether the block
 * found joins the selection.
 */
export const SELECTION_NEAREST_INPUT = object({
  direction: oneOf(STEP_DIRECTIONS, "The way to look from the selected block"),
  add: optional(boolean("Add the block found to your selection")),
});

/**
 * The input of `board.selection.walk` (#1830): whether to walk along lines or to the block at a
 * line's end, and the way: next or previous along lines, one of the four directions along blocks.
 */
export const SELECTION_WALK_INPUT = object({
  along: oneOf(WALK_ALONG, "line: walk the lines leaving a block; block: go to a block"),
  direction: oneOf(
    WALK_DIRECTIONS,
    "next or previous along lines; left, right, up or down along blocks",
  ),
});

/**
 * Builds a selection command from its parts. Its name stays a literal type.
 */
function selection<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  input: Schema<Input>,
  select: (input: Input, source: SelectionSource, current: readonly string[]) => SelectionPlan,
  keys: readonly KeyBinding[] = [],
): SelectionCommand<Input> & { readonly name: Name } {
  return {
    kind: "selection",
    name,
    title,
    description,
    effect: "read",
    input,
    select,
    ...(keys.length === 0 ? {} : { keys }),
  };
}

/**
 * Every selection command, declared with literal names.
 */
const SELECTION_COMMAND_TABLE = [
  selection(
    "board.selection.set",
    "Select",
    "Makes your selection exactly the blocks and connectors named. An id the board does not " +
      "have, or a block inside a frame hiding its contents, is left out and listed in " +
      "`dropped`. Changes only your own selection, which others see as your presence.",
    SELECTION_IDS_INPUT,
    (input, source) => planSet(source, input.ids),
  ),
  selection(
    "board.selection.add",
    "Add to the selection",
    "Adds the blocks and connectors named to your selection. An id the board does not have, or " +
      "a block a frame hides, is left out and listed in `dropped`.",
    SELECTION_IDS_INPUT,
    (input, source, current) => planAdd(source, current, input.ids),
  ),
  selection(
    "board.selection.remove",
    "Remove from the selection",
    "Takes the blocks and connectors named out of your selection; an id the board does not " +
      "have is listed in `dropped`.",
    SELECTION_IDS_INPUT,
    (input, source, current) => planRemove(source, current, input.ids),
  ),
  selection(
    "board.selection.clear",
    "Select nothing",
    "Empties your selection.",
    NOTHING,
    () => ({ selection: [], dropped: [], note: null }),
  ),
  selection(
    "board.selection.all",
    "Select all",
    "With blocks selected that all sit directly in one frame, selects that frame's other " +
      "blocks too; pressed again, or with nothing selected, a top-level " +
      "selection or `whole`, every block that is not locked in place or inside a frame hiding " +
      "its contents, and every connector that is not hidden with them (#66). With `scope`, a " +
      "frame's id, only what the frame holds at any depth and the connectors between those " +
      "blocks. A scope that is not a frame is refused.",
    SELECTION_ALL_INPUT,
    (input, source, current) => planAll(source, input.scope, current, input.whole === true),
    [{ keys: "Ctrl+A", when: "board" }],
  ),
  selection(
    "board.selection.similar",
    "Select similar",
    "Selects every block like the selected ones (#61): of the same kind, and with `by` holding " +
      "`color` the same fill; with `by` left out, kind and color when every selected kind takes " +
      "a fill, else kind alone. It looks inside the frame holding the first selected block, " +
      "frames within it included, or across the board for a top-level block. Locked and hidden " +
      "blocks are left out, and nothing selected is refused.",
    SELECTION_SIMILAR_INPUT,
    (input, source, current) => planSimilar(source, current, input.by),
  ),
  selection(
    "board.selection.invert",
    "Select inverse",
    "Selects what the selection leaves out (#66): with blocks selected that all sit directly in " +
      "one frame, or all at the top of the board, the other blocks there and the connectors " +
      "between them; with blocks in several frames, or nothing selected, every other block and " +
      "connector. Locked and hidden blocks are left out.",
    NOTHING,
    (_, source, current) => planInvert(source, current),
    [{ keys: "Ctrl+Shift+A", when: "board" }],
  ),
  selection(
    "board.selection.filter",
    "Filter the selection",
    "Keeps only the selected blocks of one kind, or only the selected lines with `connector`; " +
      "or, with `tag` (a tag's id, as board_block_read lists the board's " +
      "tags), only the selected blocks carrying that tag. A kind or tag the selection holds " +
      "none of leaves it as it was and says so in `note`.",
    SELECTION_FILTER_INPUT,
    (input, source, current) => planFilter(source, current, filterKeep(input)),
  ),
  selection(
    "board.selection.area",
    "Select an area",
    "Selects what a rectangle on the board takes, as dragging a marquee does: with `touch`, " +
      "every block it touches and the frames it holds whole; with `precise`, as a long press " +
      "before dragging does, only blocks at least 90 percent inside it. Lines are taken when " +
      "every end is inside, an end on a block when the rectangle holds the whole block. Never " +
      "a block locked in place or hidden by a frame. With `add`, added to your selection; an " +
      "area of no size leaves it as it was.",
    SELECTION_AREA_INPUT,
    (input, source, current) => planArea(source, current, input, input.mode, input.add === true),
  ),
  selection(
    "board.selection.lasso",
    "Select with a lasso",
    "Selects what a freeform loop on the board holds whole, as drawing with the Lasso tool " +
      "does: the loop runs through `points` and closes from the last back to the first, and " +
      "takes a block only when every part of it is inside, whatever its kind. A loop that " +
      "crosses itself leaves the part it wraps twice outside. Lines are taken when every end " +
      "is inside, an end on a block when the loop holds the whole block. Never a block locked " +
      "in place or hidden by a frame. With `change` add or remove, what it holds joins or " +
      "leaves your selection; a loop of fewer than three points or no area leaves it as it was.",
    SELECTION_LASSO_INPUT,
    (input, source, current) => planLasso(source, current, input.points, input.change ?? "replace"),
  ),
  selection(
    "board.selection.next",
    "Select the next item",
    "Selects the block after your selected one in reading order (rows top to bottom, each left " +
      "to right), among the blocks in the same frame, or at the top of the board; wraps at the " +
      "end. With nothing selected, the board's first block. Lines and blocks a frame hides are " +
      "passed over (#190).",
    NOTHING,
    (_, source, current) => planStep(source, current, 1),
    [{ keys: "Tab", when: "board" }],
  ),
  selection(
    "board.selection.previous",
    "Select the previous item",
    "Selects the block before your selected one in reading order, among the blocks in the same " +
      "frame, or at the top of the board; wraps at the start. With nothing selected, the " +
      "board's last block (#190).",
    NOTHING,
    (_, source, current) => planStep(source, current, -1),
    [{ keys: "Shift+Tab", when: "board" }],
  ),
  selection(
    "board.selection.nearest",
    "Select the nearest item",
    "Selects the block nearest your selected one in `direction`, within a quarter turn, among " +
      "the blocks in the same frame; with `add`, adds it to your selection. With nothing found " +
      "the selection stays and `note` says so (#190).",
    SELECTION_NEAREST_INPUT,
    (input, source, current) => planNearest(source, current, input.direction, input.add === true),
    nearestKeys(),
  ),
  selection(
    "board.selection.children",
    "Select inside the frame or group",
    "With one frame or group selected, selects the blocks it holds directly, in reading order " +
      "(#190, #189).",
    NOTHING,
    (_, source, current) => planChildren(source, current),
    [{ keys: "Ctrl+Shift+ArrowDown", when: "selection" }],
  ),
  selection(
    "board.selection.parent",
    "Select the frame or group",
    "Selects the frame or group holding your selected block, one level up each time; at the " +
      "top of the board the selection stays (#190, #189).",
    NOTHING,
    (_, source, current) => planParent(source, current),
    [
      { keys: "Ctrl+Shift+ArrowUp", when: "selection" },
      { keys: "Shift+Enter", when: "selection" },
    ],
  ),
  selection(
    "board.selection.walk",
    "Walk along lines",
    "Walks the board's lines without a pointer (#1830). With `along` line and a block selected, " +
      "selects the line leaving it next (`direction` next) or last (previous), clockwise from the " +
      "top; with a line selected, the next or previous line leaving the same block. With `along` " +
      "block and a line selected, selects the block at its end in `direction` (left, right, up or " +
      "down); with a block selected, the nearest block that way. Anything else leaves the " +
      "selection and says why in `note`.",
    SELECTION_WALK_INPUT,
    (input, source, current) => planWalk(source, current, input.along, input.direction),
    [
      {
        keys: "Ctrl+Shift+ArrowLeft",
        when: "selection",
        input: { along: "line", direction: "previous" },
      },
      {
        keys: "Ctrl+Shift+ArrowRight",
        when: "selection",
        input: { along: "line", direction: "next" },
      },
    ],
  ),
] as const satisfies readonly SelectionCommand[];

/**
 * Every selection command.
 */
export const SELECTION_COMMANDS: readonly SelectionCommand[] = [
  ...SELECTION_COMMAND_TABLE,
  ...PRESENCE_COMMANDS,
];

/**
 * A selection command's name, as a literal union.
 */
export type SelectionCommandName = (typeof SELECTION_COMMAND_TABLE)[number]["name"];
