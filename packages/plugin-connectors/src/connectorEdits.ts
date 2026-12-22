/**
 * @module
 * The connectors plugin's board edits (#1544, ADR-0393): connecting many blocks to one, joining
 * blocks brought close, a connected copy, moving an end, styling, a look, a label, a block put into
 * a line, bends, floating ends and reversing. Each is planned wherever a board is planned (the
 * board worker, the core's MCP gateway) against the board as `PlanBoard`, and is in the registry
 * the MCP gateway reads while the plugin is on.
 *
 * What a stored connector is (the protocol's shapes, the model's connectors and routes) is the
 * core's, and so are the three edits the core's own features make with stored lines whatever the
 * switch: `board.connector.add`, `board.connector.remove` and `board.connectors.remove`, which
 * restoring a past version, discarding a thread, duplicating, importing and removing a frame run.
 */
import {
  boolean,
  checkMovedEnd,
  CONNECTION_LIMITS_FIELD,
  CONNECTION_RULE_LIST,
  type EditCommand,
  FIELDS,
  type KeyBinding,
  list,
  number,
  object,
  oneOf,
  optional,
  type PlanBoard as Board,
  type PlanPlace,
  type Schema,
  text,
} from "@notorious/commands";
import { BLOCK_KINDS, LINE_LOOK_IDS, LINE_LOOKS, lookPatch } from "@notorious/model/blocks";
import {
  type BoardOperation,
  CONNECTOR_ENDS,
  CONNECTOR_SIDES,
  CONNECTOR_STYLE,
  CONNECTOR_STYLE_PATCH,
  CONNECTOR_WAYPOINTS,
  ITEM_ID_PATTERN,
  LABEL_COLOR,
  LABEL_ID,
  LABEL_ORIENTATION,
  LABEL_POSITION,
  LABEL_SIZE,
  LABEL_TEXT,
  MAX_CONNECTOR_LABELS,
} from "@notorious/protocol";
import { planFloat } from "./floatPlans.ts";
import { INSERT_PLACES, planInsertBlock } from "./insertPlan.ts";
import {
  boardMultiConnectSource,
  MAX_MULTI_CONNECTIONS,
  planConnectMany,
} from "./multiConnectPlans.ts";
import {
  boardNearSource,
  DEFAULT_NEAR_DISTANCE,
  MAX_NEAR_BLOCKS,
  MAX_NEAR_DISTANCE,
  planConnectNear,
} from "./proximityPlans.ts";
import { planAddConnected } from "./quickCreatePlan.ts";

/**
 * The most connectors one `board.connector.style` or `board.connector.reverse` changes: every
 * connector of a large board's selection.
 */
export const MAX_STYLED_CONNECTORS = 10_000;

/**
 * The connectors a style change or a reversal names: one to 10,000, none twice.
 */
const STYLED_CONNECTORS = list(
  text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A connector id" }),
  { min: 1, max: MAX_STYLED_CONNECTORS, unique: true, description: "The connectors" },
);

/**
 * Builds an edit command from its parts, so each one reads as a single declaration. Its name
 * stays a literal type, so the page's rows can only name a command that exists
 * (`ConnectorCommand` in `@notorious/app/plugin`).
 */
function edit<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  input: Schema<Input>,
  plan: (input: Input, board: Board, at: PlanPlace) => readonly BoardOperation[],
  keys?: readonly KeyBinding[],
): EditCommand<Input> & { readonly name: Name } {
  const command = { kind: "edit", name, title, description, effect: "write", input, plan } as const;
  return keys === undefined ? command : { ...command, keys };
}

/**
 * Quick create from the keyboard (#1726, ADR-0428): Alt+Shift and an arrow add the connected
 * copy on that side of the one selected block, the same command a connection dot's press runs,
 * beside Alt and an arrow for duplicate (ADR-0417). The key fills `id` from the selection.
 */
const QUICK_CREATE_KEYS: readonly KeyBinding[] = (
  [["ArrowUp", "top"], ["ArrowRight", "right"], ["ArrowDown", "bottom"], [
    "ArrowLeft",
    "left",
  ]] as const
).map(([key, side]) => ({
  keys: `Alt+Shift+${key}`,
  when: "selection",
  input: { side },
  target: "id",
}));

/**
 * The first id from l1 to l20 that none of a connector's labels has, for a label added without
 * one; l1 for a connector the board does not have, which refuses the edit.
 */
function freeLabelId(board: Board, id: string): string {
  const taken = new Set(board.connector(id)?.labels?.map((label) => label.id) ?? []);
  for (let number = 1; number <= MAX_CONNECTOR_LABELS; number++) {
    if (!taken.has(`l${number}`)) return `l${number}`;
  }
  return `l${MAX_CONNECTOR_LABELS + 1}`;
}

/**
 * The connectors plugin's edits, in the order the board's table listed them.
 */
export const CONNECTOR_EDIT_TABLE = [
  edit(
    "board.connector.add_many",
    "Connect many blocks to one",
    "Draws a connector from each of up to 1,000 blocks in `from` to the block `to`, as one " +
      "change and one undo step, each elbowed as board.connector.add draws it. `fromAnchor`, " +
      "`toAnchor` and `style` apply to every connector. `refuse` holds each pair to rules " +
      "exactly as board.connector.add does (self, repeat, loop): the whole change is refused " +
      "with invalid naming up to five pairs and the rule each breaks, unless `skip_refused` is " +
      "true, which leaves those pairs out and draws the rest. A block that does not exist is " +
      "refused with missing before anything changes, and more than 1,000 blocks with " +
      "too_large. When every pair is left out nothing changes and the answer's seq is null.",
    object({
      from: list(FIELDS.block, {
        min: 1,
        max: MAX_MULTI_CONNECTIONS,
        unique: true,
        description: "The blocks the connectors start at",
      }),
      to: FIELDS.block,
      fromAnchor: optional(FIELDS.anchor),
      toAnchor: optional(FIELDS.anchor),
      style: optional(CONNECTOR_STYLE),
      refuse: optional(CONNECTION_RULE_LIST),
      skip_refused: optional(
        boolean("Leave out the pairs that break a rule in refuse instead of refusing the change"),
      ),
    }),
    (input, board) => planConnectMany(boardMultiConnectSource(board), input),
  ),
  edit(
    "board.block.connect_near",
    "Connect blocks brought close together",
    "Joins each of up to 1,000 blocks in `ids` to the nearest block within `distance` of it, as " +
      "one change and one undo step (#508): what dropping a moved block close to another does. " +
      "distance is the gap between the two boxes in board units, 0 to 10,000, 40 when left out. " +
      "Only the nearest block is joined. A frame, the block itself, the frame holding it and a " +
      "block it is already joined to in either direction are passed over, and a pair found " +
      "from both blocks is joined once. The connector runs from the block further left to the " +
      "other, its right side to the other's left, or from the upper block's bottom to the " +
      "lower block's top when they sit more above and below each other. Locks do not stop it, " +
      "as a connector does not change the blocks it joins. When nothing is near the answer's " +
      "seq is null. Refused with missing for a block that is not there, bad_block for a frame, " +
      "invalid for a distance out of range and too_large for more than 1,000 blocks.",
    object({
      ids: list(FIELDS.block, {
        min: 1,
        max: MAX_NEAR_BLOCKS,
        unique: true,
        description: "The blocks to join to the blocks near them",
      }),
      distance: optional(
        number({
          min: 0,
          max: MAX_NEAR_DISTANCE,
          description:
            `The most board units between two boxes; ${DEFAULT_NEAR_DISTANCE} when left out`,
        }),
      ),
    }),
    (input, board) => planConnectNear(boardNearSource(board), input),
  ),
  edit(
    "board.block.add_connected",
    "Add a connected copy of a block",
    "Adds a copy of a block beside it on one side, joined from that side to the copy's facing " +
      "side, as one change: what a click on a connection dot does. The copy takes the block's " +
      "kind, size and style but not its text, and sits 80 units away, further out past any " +
      "block in the way (at most 10 steps). It stays in the block's frame when it fits there. " +
      "With `connect` false no connector is added; `line` styles the connector as " +
      "board.connector.style does, elbowed unless it names a shape. A frame is refused with " +
      "bad_block and a block locked in place with locked. The answer names the copy in `created`.",
    object({
      id: FIELDS.block,
      side: oneOf(CONNECTOR_SIDES, "The side to add the copy beside: top, right, bottom or left"),
      connect: optional(boolean("Whether to join the copy to the block; true when left out")),
      line: optional(CONNECTOR_STYLE),
    }),
    (input, board) => planAddConnected(input, board),
    QUICK_CREATE_KEYS,
  ),
  edit(
    "board.connector.reconnect",
    "Reconnect a connector",
    "Moves one end of a connector, `from` or `to`, to a block and an anchor on it, as one " +
      "change: auto when the anchor is left out, the middle of a side, or { x, y } fractions of " +
      "the block. Give `point` instead of `block`, { x, y } in board units, to free the end at " +
      "that point on the board. The other end stays where it is. Missing for a connector or " +
      "block that does not exist. `refuse` holds the connector it makes to rules, as " +
      "board.connector.add does, read without the connector itself; `limits` holds the moved end's " +
      "block to its most connectors (`outgoing` for from, `incoming` for to).",
    object({
      id: FIELDS.connector,
      end: oneOf(CONNECTOR_ENDS, "The end to move: from or to"),
      block: optional(FIELDS.block),
      anchor: optional(FIELDS.anchor),
      point: optional(FIELDS.point),
      refuse: optional(CONNECTION_RULE_LIST),
      limits: optional(CONNECTION_LIMITS_FIELD),
    }),
    (input, board) => {
      const { id, end, block, anchor, point } = input;
      // An end given both or neither is the board's to refuse, by name, before any rule.
      const target = point === undefined ? block : block === undefined ? point : undefined;
      if (target !== undefined) {
        checkMovedEnd(board, { id, end, target }, input.refuse, input.limits);
      }
      return [{
        action: "reconnect",
        id,
        end,
        ...(block === undefined ? {} : { block, anchor: anchor ?? "auto" }),
        // The board refuses an end given both or neither, and an anchor on a free end, by name.
        ...(point === undefined ? {} : { point }),
        ...(block === undefined && anchor !== undefined ? { anchor } : {}),
      }];
    },
  ),
  edit(
    "board.connector.style",
    "Style connectors",
    "Changes how one connector or many are drawn, as one change: each field the patch names is " +
      "set, or reset to its default with null. startCap and endCap are the caps at the from and " +
      "to ends: none, stealth, rounded_stealth, arrow, filled_triangle, " +
      "triangle, filled_diamond, diamond, filled_oval, oval, erd_one, erd_many, erd_only_one, " +
      "erd_zero_or_one, erd_one_or_many and erd_zero_or_many (none and stealth by default). " +
      "stroke is solid, dashed or dotted; width is 1 to 24 board units (2 by default); color is " +
      "a palette name such as blue, #rrggbb, or auto for the theme's own; opacity is 0 to 1. " +
      "The whole change is refused when any connector is missing.",
    object({ ids: STYLED_CONNECTORS, patch: CONNECTOR_STYLE_PATCH }),
    (input) => {
      // One frozen patch for every connector, so the board reads and checks it once.
      const style = Object.freeze(input.patch);
      return input.ids.map((id) => ({ action: "line", id, style }));
    },
  ),
  edit(
    "board.connector.look",
    "Give connectors a look",
    "Gives one connector or many a named look, as one change (#516, ADR-0210): a look sets what " +
      "a line means (its caps, its stroke and whether it flows) and leaves its route, color, " +
      "width and opacity as they are. The looks: " +
      LINE_LOOKS.map((each) => `${each.id} (${each.description})`).join(", ") +
      ". A read of a connector shows its style, whose fields say the look. The whole change is " +
      "refused when any connector is missing.",
    object({
      ids: STYLED_CONNECTORS,
      look: oneOf(LINE_LOOK_IDS, "The look's id, one of those listed"),
    }),
    (input) => {
      // One frozen patch for every connector, as board.connector.style gives.
      const style = Object.freeze(lookPatch(input.look) ?? {});
      return input.ids.map((id) => ({ action: "line", id, style }));
    },
  ),
  edit(
    "board.connector.label",
    "Label a connector",
    "Sets one label on a connector, as one change (ADR-0176): its text (up to 500 characters, " +
      "line breaks kept), where along the line it sits (position, from 0 at the line's start to " +
      "1 at its end, 0.5 the middle), whether its text stays level (orientation horizontal, " +
      "the default) or turns with the line (aligned), its type size (size, a whole number of " +
      "board units from 6 to 96, 13 by default) and its text color (color, a palette color's " +
      "name, #rrggbb, or auto for the theme's own, the default; none is refused). Name the " +
      "label by its id to change it; " +
      "leave the id out to add a label, which takes the first free id l1 to l20 and sits at the " +
      "middle unless a position is given. Empty text removes the label. A connector carries at " +
      "most 20 labels; a new label without text, or a 21st, is refused with invalid, and a " +
      "connector or a label to remove that does not exist with missing. Every connector read " +
      "lists its labels.",
    object({
      id: FIELDS.connector,
      label: optional(LABEL_ID),
      text: optional(LABEL_TEXT),
      position: optional(LABEL_POSITION),
      orientation: optional(LABEL_ORIENTATION),
      size: optional(LABEL_SIZE),
      color: optional(LABEL_COLOR),
    }),
    (input, board) => {
      const { id, label, ...fields } = input;
      return [{ action: "label", id, label: label ?? freeLabelId(board, id), ...fields }];
    },
  ),
  edit(
    "board.connector.insert_block",
    "Insert a block into a connector",
    "Puts a block into a connector, as one change (#45, #1901). `place` is `along`, the " +
      "default, which puts the block into the middle and splits the line in two, or `end`, " +
      "which puts it past the line's end. Along: the block, of " +
      "its kind's default size, is centered on `at` ({ x, y } in board units) or the middle " +
      "between the line's two ends; the connector then runs from its start to the block and a " +
      "second connector in the same style runs from the block to the old end, keeping that " +
      "end's anchor; each label stays on the half it sat on, placed along that half as it was " +
      "along the whole line. End: the block is centered on `at` or 80 units past the end in " +
      "the line's direction, and a second connector in the same style runs from the end block " +
      "to it, or, for a free end, the line is moved onto it. A note, a sticky, a shape or a " +
      "text block can be put in; any other kind is refused with bad_block, a `place` that is " +
      "neither along nor end with invalid naming `place`, and a connector that does not exist " +
      "or whose end is gone with missing. The answer names the block and the new connector in " +
      "`created`.",
    object({
      id: FIELDS.connector,
      kind: oneOf(BLOCK_KINDS, "What kind of block to put in: note, sticky, shape or textBlock"),
      place: optional(
        oneOf(INSERT_PLACES, "Where to put it: along (the middle, splitting the line) or end"),
      ),
      at: optional(FIELDS.point),
    }),
    (input, board) => planInsertBlock(input, board),
  ),
  edit(
    "board.connector.waypoints.set",
    "Bend a connector through points",
    "Replaces the points a connector's line bends through, as one change and one undo step " +
      "(ADR-0198): `points` lists them in order from the connector's start to its end, each " +
      "{ x, y } in board units, at most 64. A straight line runs through them point to point, " +
      "a curved line as one smooth spline, an elbowed line at right angles; an end that is " +
      "auto leaves its block towards the nearest point. An empty list takes the bends away, " +
      "so the line runs the shape's own path again. Reversing the connector reverses the " +
      "points. Missing for a connector that does not exist, and invalid for more than 64 " +
      "points or a point that is not a finite number within the board. Every connector read " +
      "lists its waypoints.",
    object({ id: FIELDS.connector, points: CONNECTOR_WAYPOINTS }),
    (input) => [{ action: "waypoints", id: input.id, points: input.points }],
  ),
  edit(
    "board.connector.float",
    "Float connector ends",
    "Lets the ends of one connector or many float (#523): an end pinned to a side's middle or " +
      "an exact point of its block becomes an `auto` end on the same block, which leaves the " +
      "block where the line toward the other end crosses its outline and follows the blocks as " +
      "they move. Both ends, or only `end`. A free end and an end that already floats stay as " +
      "they are, so a connector with nothing to float changes nothing. One change; missing " +
      "for a connector that does not exist.",
    object({
      ids: STYLED_CONNECTORS,
      end: optional(oneOf(CONNECTOR_ENDS, "Only this end: from or to; both when left out")),
    }),
    (input, board) => planFloat(board, input.ids, input.end),
  ),
  edit(
    "board.connector.reverse",
    "Reverse connectors",
    "Swaps the two ends of one connector or many, each with its anchor, as one change, so each " +
      "runs the other way; the caps stay at the start and the end, so an arrowhead now points " +
      "at what was the start. Missing for a connector that does not exist.",
    object({ ids: STYLED_CONNECTORS }),
    (input) => input.ids.map((id) => ({ action: "reverse", id })),
  ),
] as const satisfies readonly EditCommand[];

/**
 * The name of one of the plugin's edits: a literal union.
 */
export type ConnectorEditName = (typeof CONNECTOR_EDIT_TABLE)[number]["name"];
