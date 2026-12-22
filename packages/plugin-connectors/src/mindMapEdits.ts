/**
 * @module
 * The connectors plugin's mind map edits (#166, ADR-0230, ADR-0394): `board.mindmap.child`, what
 * Tab while typing in a node runs, and `board.mindmap.sibling`, what Enter runs. Each is planned
 * wherever a board is planned (the board worker, the core's MCP gateway) against the board as
 * `PlanBoard`. Which block is a node's parent and which its children is the core's
 * (`mapParent`, `mapChildren`), read by the page's editor whatever the switch.
 */
import {
  boolean,
  type EditCommand,
  FIELDS,
  type KeyBinding,
  number,
  object,
  oneOf,
  optional,
  type PlanBoard as Board,
  text,
} from "@notorious/commands";
import { type BoardOperation, CONNECTOR_SIDES, MAP_LAYOUTS } from "@notorious/protocol";
import { planMapPromote, planMapReorder } from "./mindMapKeys.ts";
import { planMapCollapse } from "./mindMapCollapse.ts";
import { planMapColor, planMapLayout, planMapReparent } from "./mindMapMoves.ts";
import { MAX_OUTLINE_TEXT, planMapAdd } from "./mindMapOutline.ts";
import { planMapChild, planMapSibling } from "./mindMapTyping.ts";

/**
 * Builds an edit command from its parts, its name a literal type.
 */
function edit<const Name extends string, Input>(
  name: Name,
  title: string,
  description: string,
  input: EditCommand<Input>["input"],
  plan: (input: Input, board: Board) => readonly BoardOperation[],
  keys?: readonly KeyBinding[],
): EditCommand<Input> & { readonly name: Name } {
  const command = { kind: "edit", name, title, description, effect: "write", input, plan } as const;
  return keys === undefined ? command : { ...command, keys };
}

/**
 * Whether Tab or Enter lays the map out around the node it adds (ADR-0520): true when left out. The
 * page sends false for a map it counts past the most a key lays out, so the plan reads none of it.
 */
const LAY_OUT = optional(
  boolean("Whether to lay the map out around the new node; true when left out"),
);

/**
 * Ctrl+PageUp and Ctrl+PageDown move the selected node among its siblings (#1832): one place earlier
 * and one place later. Ctrl and an arrow select the nearest block (`board.selection.nearest`), and
 * Ctrl with Alt is what AltGr sends, so the page keys carry it. The key fills `id` from the
 * selection; on a block that is no mind map node the edit is refused by name.
 */
const REORDER_KEYS: readonly KeyBinding[] = (
  [["PageUp", "earlier"], ["PageDown", "later"]] as const
).map(([key, direction]) => ({
  keys: `Ctrl+${key}`,
  when: "selection",
  input: { direction },
  target: "id",
}));

/**
 * The mind map edits, in the order the board's table listed them.
 */
export const MIND_MAP_EDIT_TABLE = [
  edit(
    "board.mindmap.add",
    "Add a mind map from an outline",
    "Makes a whole mind map from `outline` in one change (#1833): a nested list, a dash or star or " +
      "number and a space before each item and each level indented under the one above, whose " +
      "first item is the root and whose items below are its branches. Every item becomes a shape " +
      "with its words as text, joined to its parent by a branch line, all placed by the layout's " +
      "engine as board.mindmap.layout places a map. `x` and `y` are the root's top left corner " +
      "(0, 0 when left out) and `layout` is right_tree, down_tree, right_elbows, down_elbows, " +
      "two_sided or two_sided_colorful (right_tree when left out). The answer names every block " +
      "made in `created`, root first. At most 2,000 items, 32 levels, 500 characters an item and " +
      "200,000 characters in all; an outline with no item, with a second root or past a limit is " +
      "refused by name and nothing is added. Item words are plain text, never run.",
    object({
      outline: text({
        min: 1,
        max: MAX_OUTLINE_TEXT,
        description: "The nested list: one item a line, a level of indent under its parent",
      }),
      layout: optional(oneOf(MAP_LAYOUTS, "The map's layout; right_tree when left out")),
      x: optional(number({ min: -1e9, max: 1e9, description: "The root's left edge" })),
      y: optional(number({ min: -1e9, max: 1e9, description: "The root's top edge" })),
    }),
    (input, board) => planMapAdd(input, board),
  ),
  edit(
    "board.mindmap.child",
    "Add a child to a mind map node",
    "Adds a child to block `id` in a mind map, as Tab while typing in it and its plus circles " +
      "do (#166, #1902): a copy of the block (its kind, size and style, not its text, and never " +
      "a root's mapRoot or mapLayout) 80 units out on `side` when it has no children there yet, " +
      "otherwise 16 units past its last child on that side, further on past blocks in the way, " +
      "joined by an elbowed line from that side to the child's facing side. With no side the " +
      "child grows on the branch's own side: away from the block's parent, or for a root to the " +
      "right (down for a root laid out down_tree or down_elbows). The answer names the child in " +
      "`created`. A frame is refused with bad_block, a side that is not top, right, bottom or " +
      "left by name, a spot past the board's edge with invalid. In a map with a marked root of at " +
      "most 100 nodes, with no side named, the whole map is laid out in the same change as the " +
      "add (ADR-0520): the child stands past its last sibling, nodes move to the layout's " +
      "places with 80 between levels and 16 between siblings, and the answer's moves are part " +
      "of the one change. A larger map keeps the child where it was placed.",
    object({
      id: FIELDS.block,
      side: optional(
        oneOf(CONNECTOR_SIDES, "The side the child grows on: top, right, bottom or left"),
      ),
      layOut: LAY_OUT,
    }),
    (input, board) => planMapChild(input, board),
  ),
  edit(
    "board.mindmap.sibling",
    "Add a sibling to a mind map node",
    "Adds a sibling after block `id` in a mind map, as Enter while typing in it does (#166): a " +
      "copy of the block 16 units past it along its branch (below it on a branch to the left or " +
      "right, to its right on one up or down), further on past blocks in the way, joined by an " +
      "elbowed line from its parent, the block whose line comes into it. The answer names it " +
      "in `created`. A block with no line coming into it (a root) is refused with invalid; add " +
      "its children with board.mindmap.child. In a map with a marked root of at most 100 nodes " +
      "the whole map is laid out in the same change (ADR-0520), the sibling standing right " +
      "after the block among its parent's children; a larger map keeps it where it was placed.",
    object({ id: FIELDS.block, layOut: LAY_OUT }),
    (input, board) => planMapSibling(input, board),
  ),
  edit(
    "board.mindmap.reparent",
    "Move a mind map branch under another node",
    "Moves branch `id`, the node and everything below it, under node `parent` in a mind map " +
      "(#1903), as dropping a node on another does: the line into `id` leaves its old parent for " +
      "`parent`, joined on `side` (the new parent's own branch side when left out) to the " +
      "node's facing side, and every line of the branch takes the color of the branch it joins. " +
      "Nothing is moved on the board; lay the map out with board.mindmap.layout. A node already " +
      "under `parent` changes nothing. Refused with invalid for a root (no line comes into " +
      "it), for `parent` that is `id` or a node of its own branch, and for a `parent` in no " +
      "mind map, bad_block for a frame and missing for a block that is not there.",
    object({
      id: FIELDS.block,
      parent: FIELDS.block,
      side: optional(
        oneOf(
          CONNECTOR_SIDES,
          "The side of the new parent the branch grows on: top, right, bottom or left",
        ),
      ),
    }),
    (input, board) => planMapReparent(input, board),
  ),
  edit(
    "board.mindmap.promote",
    "Move a mind map node up a level",
    "Moves node `id`, with everything below it, up a level in a mind map (#1832), as Shift+Tab " +
      "while typing in it does: the line into it leaves its parent for its grandparent, the node " +
      "standing right after its old parent among the grandparent's children, every line of the " +
      "branch takes the color of the branch it joins, and the whole map is laid out in the same " +
      "change, the root kept where it is. Refused with invalid for a root, for a first level " +
      "node (its parent is the root) and for a block in no mind map, bad_block for a frame and " +
      "missing for a block that is not there.",
    object({ id: FIELDS.block }),
    (input, board) => planMapPromote(input, board),
  ),
  edit(
    "board.mindmap.reorder",
    "Move a mind map node among its siblings",
    "Moves node `id` one place `direction` (earlier or later) among its siblings in a mind map " +
      "(#1832), as Ctrl+PageUp and Ctrl+PageDown do on a selected node: siblings are ordered as the map's " +
      "layout reads them, down the page or across it for a map laid out down, and the whole map " +
      "is laid out in the same change, the root kept where it is. A node already first or last, " +
      "and a root, change nothing. Refused with invalid for a block in no mind map, bad_block " +
      "for a frame and missing for a block that is not there.",
    object({ id: FIELDS.block, direction: oneOf(["earlier", "later"], "earlier or later") }),
    (input, board) => planMapReorder(input, board),
    REORDER_KEYS,
  ),
  edit(
    "board.mindmap.layout",
    "Lay out a mind map",
    "Lays out the whole mind map that holds block `id` (#1903) as its root's layout says, as one " +
      "change: every node placed by the layout's engine (a tree to the right or down, or both " +
      "sides), the root kept where it is, and each line leaving its parent by the side facing " +
      "the child. With `layout` the root takes that layout first (right_tree, down_tree, " +
      "right_elbows, down_elbows, two_sided or two_sided_colorful) and every branch is drawn as " +
      "it says: curved lines, or elbowed ones for the elbows layouts, in a color each for " +
      "two_sided_colorful and in the root's color for the others. Refused with invalid for a " +
      "block in no mind map and for a layout that would put a node past the board's edge, " +
      "bad_block for a frame and missing for a block that is not there.",
    object({
      id: FIELDS.block,
      layout: optional(oneOf(MAP_LAYOUTS, "The layout the root takes before the map is laid out")),
    }),
    (input, board) => planMapLayout(input, board),
  ),
  edit(
    "board.mindmap.collapse",
    "Collapse or expand a mind map branch",
    "Collapses node `id` of a mind map (#1833), as a node's Collapse branch does: the nodes only " +
      "it leads to, its whole branch, and their lines are put away for everyone as one change and " +
      "one undo step, and `collapsed` false expands the node, showing them again. Nothing is moved " +
      "or removed, and agents, search and export still read every node; board.mindmap.read " +
      "still lists the branch. A node already that way changes nothing (the answer's seq is " +
      "null). Refused with invalid for a block in no mind map and for collapsing a node with no " +
      "branch below it, bad_block for a frame, missing for a block that is not there and " +
      "locked_block for a node locked in place.",
    object({
      id: FIELDS.block,
      collapsed: optional(
        boolean("True, or left out, to collapse the branch; false to expand it"),
      ),
    }),
    (input, board) => planMapCollapse(input, board),
  ),
  edit(
    "board.mindmap.color",
    "Set a mind map branch's color",
    "Sets the color of branch `id` (#1903): the line into it and the lines into every node below " +
      "it, as one change. For a root they are every line of the map, and the root's own border " +
      "takes the color too. `color` is a palette color's name (violet) or #rrggbb; anything else " +
      "is invalid. bad_block for a frame and missing for a block that is not there.",
    object({
      id: FIELDS.block,
      color: text({
        max: 24,
        pattern: /^(?:[a-z]+(?:_[a-z]+)*|#[0-9a-fA-F]{6})$/,
        description: "A palette color's name, such as violet, or #rrggbb",
      }),
    }),
    (input, board) => planMapColor(input, board),
  ),
] as const satisfies readonly EditCommand[];

/**
 * The name of one of the mind map edits: a literal union.
 */
export type MindMapEditName = (typeof MIND_MAP_EDIT_TABLE)[number]["name"];
