/**
 * @module
 * Mind maps (#166, ADR-0230, ADR-0394, ADR-0423): a tree typed at typing speed, as the reference
 * whiteboard's mind map is, made of the board's own blocks and elbowed lines. `board.mindmap.child`
 * adds a child to a node on one side (#1902): a copy of it (its kind, size and style, not its text,
 * and never the root's mark) on that side, past its last child there, joined from that side to the
 * child's facing side by a branch (#1903, `mindMapBranches.ts`) in a map and an elbowed line
 * elsewhere. With no side named the child grows on the branch's own side: away from the node's
 * parent, or for a root, to its right, or down for a map laid out down. `board.mindmap.sibling`
 * adds a sibling past the node along its branch, joined from the node's parent. Each is one change;
 * a spot a card or a shape takes is passed by. People type them with Tab and Enter while editing a
 * node and press a node's plus circles; agents run the same commands. Reading a map's parent and
 * children is the core's (`mapParent`, `mapChildren` in `@notorious/commands`).
 *
 * ```mermaid
 * flowchart LR
 *   ROOT["Root"] -->|"Tab or a plus: board.mindmap.child"| A["A"]
 *   A -.->|"Enter: board.mindmap.sibling"| B["B, past A on its branch"]
 *   ROOT --> B
 * ```
 */
import {
  CommandError,
  MAP_LEVEL_GAP,
  MAP_SIBLING_GAP,
  mapChildren,
  mapParent,
  newLineShape,
  type PlanBlock as Block,
  type PlanBoard as Board,
} from "@notorious/commands";
import { blockDefinition, quickCreatePlace, type QuickRect } from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import { branchLine } from "./mindMapBranches.ts";
import { type BoardOperation, type ConnectorSide, MAX_COORDINATE } from "@notorious/protocol";

/**
 * How many spots further on a new node tries past ones taken.
 */
const MAP_STEPS = 50;

/**
 * How many of a node's children a key reads to find where the next goes.
 */
const MOST_CHILDREN_READ = 1_000;

/**
 * The side facing `side`: a child on a node's right joins at its own left.
 */
const FACING: Readonly<Record<ConnectorSide, ConnectorSide>> = Object.freeze({
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right",
});

/**
 * The style fields only a root carries, left off every copy.
 */
const ROOT_FIELDS: ReadonlySet<string> = new Set(["mapRoot", "mapLayout"]);

/**
 * The layouts that grow a map down from its root rather than to its right.
 */
const DOWN_LAYOUTS: ReadonlySet<unknown> = new Set(["down_tree", "down_elbows"]);

/**
 * The node `id`, refused by name when it is not there or is a frame, which holds no text to type.
 */
export function mapNode(board: Board, id: string): Block {
  const node = board.block(id);
  if (node === undefined) throw new CommandError("missing", `no block ${id}`);
  if (blockDefinition(node.kind)?.canContain !== false) {
    throw new CommandError("bad_block", `${id} is a frame, which is no node of a mind map`);
  }
  return node;
}

/**
 * Whether a spot is taken by a card or a shape there; a frame's inside is free board.
 */
function takenOn(board: Board): (rect: QuickRect) => boolean {
  return (rect) =>
    board.blocksOverlapping(rect).some((id) =>
      blockDefinition(board.block(id)?.kind)?.canContain !== true
    );
}

/**
 * The side `block` sits on as seen from `from`: up or down when it is further off that way than
 * across, otherwise left or right.
 */
function sideFrom(from: QuickRect, block: QuickRect): ConnectorSide {
  const across = block.x + block.w / 2 - (from.x + from.w / 2);
  const down = block.y + block.h / 2 - (from.y + from.h / 2);
  if (Math.abs(down) > Math.abs(across)) return down > 0 ? "bottom" : "top";
  return across < 0 ? "left" : "right";
}

/**
 * The side a node's branch grows on: away from its parent, or for a node with none, down for a
 * root laid out down and to the right for every other.
 */
export function branchSide(board: Board, node: Block): ConnectorSide {
  const parentId = mapParent(board.connectorsTouching(node.id), node.id);
  const parent = parentId === null ? undefined : board.block(parentId);
  if (parent !== undefined) return sideFrom(parent, node);
  return DOWN_LAYOUTS.has(node.style.mapLayout) ? "bottom" : "right";
}

/**
 * A copy of `style` with the root's own fields left off.
 */
function nodeStyle(style: Block["style"]): Block["style"] {
  return Object.fromEntries(Object.entries(style).filter(([field]) => !ROOT_FIELDS.has(field)));
}

/**
 * The edits that add a copy of `like` at `place`, joined from `parent`'s `side` to the copy's
 * facing side, in the frame `like` is in when the copy fits there; refused when the spot is off
 * the board.
 */
function addNode(
  board: Board,
  like: Block,
  link: { readonly parent: string; readonly side: ConnectorSide },
  place: QuickRect,
): BoardOperation[] {
  // Every corner on the board, or nothing is added.
  const corners = [place.x, place.y, place.x + place.w, place.y + place.h];
  if (!corners.every((value) => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE)) {
    throw new CommandError("invalid", "the new node would land past the edge of the board");
  }
  // Fresh ids for the node and its line, none the board or this plan already uses.
  const made = new Set<string>();
  const newId = (prefix: "b" | "c") => {
    const id = newCopyId(
      prefix,
      (one) => made.has(one) || board.hasBlock(one) || board.hasConnector(one),
    );
    made.add(id);
    return id;
  };
  // In the node's frame when the copy fits there; then the copy and the elbowed line to it.
  const frame = like.parent === null ? undefined : board.block(like.parent);
  const fits = frame !== undefined && place.x >= frame.x && place.y >= frame.y &&
    place.x + place.w <= frame.x + frame.w && place.y + place.h <= frame.y + frame.h;
  const id = newId("b");
  // A node of a map (#1903) joins its parent with a branch: curved or elbowed as the map's layout
  // says, in the branch's color, and a child copied from the root is plain text, no fill and no
  // border. A node of no map takes the board's line shape, elbowed on a board made before curved became the default.
  const parentBlock = board.block(link.parent);
  const branch = parentBlock === undefined ? undefined : branchLine(board, parentBlock);
  const plain = branch !== undefined && like.style.mapRoot === true;
  const kept = nodeStyle(like.style);
  const style: Block["style"] = plain ? { ...kept, fill: "none", border: "none" } : kept;
  return [{
    action: "add",
    block: {
      id,
      kind: like.kind,
      ...place,
      title: blockDefinition(like.kind)?.defaultTitle([]) ?? "",
      ...(Object.keys(style).length === 0 ? {} : { style }),
      ...(fits && frame !== undefined ? { parent: frame.id } : {}),
    },
  }, {
    action: "connect",
    id: newId("c"),
    from: link.parent,
    to: id,
    fromAnchor: link.side,
    toAnchor: FACING[link.side],
    style: branch ?? { shape: newLineShape(board) },
  }];
}

/**
 * Whether a side runs across, so the next node on it goes below the last rather than beside it.
 */
function across(side: ConnectorSide): boolean {
  return side === "left" || side === "right";
}

/**
 * The furthest along of `blocks` on a branch growing `side`: the lowest on a side across, the one
 * furthest right on a side up or down; null for none.
 */
function furthestAlong(blocks: readonly Block[], side: ConnectorSide): Block | null {
  const end = (block: Block) => across(side) ? block.y + block.h : block.x + block.w;
  return blocks.reduce<Block | null>(
    (last, block) => last === null || end(block) > end(last) ? block : last,
    null,
  );
}

/**
 * The edits that add a child to node `id` on `side` (its branch's own side when left out): a copy
 * of it MAP_LEVEL_GAP out that way when it has no children there yet, otherwise MAP_SIBLING_GAP
 * past its last child on that side, further on past spots taken. Only the add and its line: a map
 * typed at speed is laid out after (`mindMapTyping.ts`, #1832).
 */
export function placeMapChild(
  input: { readonly id: string; readonly side?: ConnectorSide | undefined },
  board: Board,
): BoardOperation[] {
  const node = mapNode(board, input.id);
  const side = input.side ?? branchSide(board, node);
  const taken = takenOn(board);
  // A node with more children than any person types is read as far as its first thousand.
  const onSide = mapChildren(board.connectorsTouching(node.id, MOST_CHILDREN_READ), node.id)
    .flatMap((child) => board.block(child) ?? [])
    .filter((child) => sideFrom(node, child) === side);
  const last = furthestAlong(onSide, side);
  const place = last === null
    ? quickCreatePlace(node, side, taken, MAP_LEVEL_GAP, MAP_STEPS)
    : quickCreatePlace(
      { x: last.x, y: last.y, w: node.w, h: node.h },
      across(side) ? "bottom" : "right",
      taken,
      MAP_SIBLING_GAP,
      MAP_STEPS,
    );
  return addNode(board, node, { parent: node.id, side }, place);
}

/**
 * The edits that add a sibling after node `id`, the add and its line alone (`mindMapTyping.ts` lays
 * the map out after, #1832): a copy of it MAP_SIBLING_GAP past it along its
 * branch (below it on a branch across, to its right on one up or down), further on past spots
 * taken, joined from its parent on the side it grows from. A node with no parent is refused: a
 * root has no siblings, and Tab adds its children.
 */
export function placeMapSibling(input: { readonly id: string }, board: Board): BoardOperation[] {
  const node = mapNode(board, input.id);
  const parentId = mapParent(board.connectorsTouching(node.id), node.id);
  const parent = parentId === null ? undefined : board.block(parentId);
  if (parentId === null || parent === undefined) {
    throw new CommandError("invalid", `${node.id} has no parent in a mind map, so no sibling`);
  }
  const side = sideFrom(parent, node);
  const along = across(side) ? "bottom" : "right";
  const place = quickCreatePlace(node, along, takenOn(board), MAP_SIBLING_GAP, MAP_STEPS);
  return addNode(board, node, { parent: parentId, side }, place);
}
