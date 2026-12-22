/**
 * @module
 * `board.block.add_connected` (#79): a copy of a block beside it on one side, joined to it by a
 * connector from that side to the copy's facing side, as one change: what a click on a
 * connection dot does, and what an agent runs to grow a flow. The copy takes the block's kind,
 * size and style, not its text, and sits a gap away (`quickCreatePlace`), further out past any
 * block in the way; inside the block's frame when it fits there.
 */
import {
  blockDefinition,
  type ConnectorSide,
  facingBack,
  quickCreatePlace,
  type QuickRect,
} from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import { type BoardOperation, type ConnectorStyle, MAX_COORDINATE } from "@notorious/protocol";
import { CommandError, newLineShape, type PlanBoard as Board } from "@notorious/commands";

/**
 * The style fields that make a block a mind map root, which no copy of a block carries.
 */
const MAP_KEYS: readonly string[] = ["mapRoot", "mapLayout"];

/**
 * What `board.block.add_connected` takes: the block, the side to add beside, whether to join
 * them (true unless false), and the joining line's style (elbowed unless it names a shape; the
 * page sends the person's last line style, #200).
 */
export interface AddConnectedInput {
  readonly id: string;
  readonly side: ConnectorSide;
  readonly connect?: boolean;
  readonly line?: ConnectorStyle;
}

/**
 * Whether a box lies wholly inside another.
 */
function inside(rect: QuickRect, frame: QuickRect): boolean {
  return rect.x >= frame.x && rect.y >= frame.y && rect.x + rect.w <= frame.x + frame.w &&
    rect.y + rect.h <= frame.y + frame.h;
}

/**
 * Whether a box lies on the board: every edge within MAX_COORDINATE of the origin.
 */
function onBoard(rect: QuickRect): boolean {
  return [rect.x, rect.y, rect.x + rect.w, rect.y + rect.h].every((value) =>
    Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
  );
}

/**
 * The block `id` and its definition, when a copy may be added beside it: refuses a block that
 * does not exist (`missing`), a block locked in place (`locked`), which shows no dots (design
 * specification 4.14), and a frame, whose sides hold its name and handles (`bad_block`).
 */
function copiableSource(id: string, board: Board) {
  const source = board.block(id);
  if (source === undefined) throw new CommandError("missing", `no block ${id}`);
  if (board.isLocked(id)) {
    throw new CommandError("locked", `${id} is locked in place and adds no connected copy`);
  }
  const definition = blockDefinition(source.kind);
  if (definition === undefined || definition.canContain) {
    throw new CommandError("bad_block", `${id} is a frame, which adds no connected copy`);
  }
  return { source, definition };
}

/**
 * The edits that add a copy of block `input.id` beside it on `input.side` and, unless
 * `connect` is false, the connector to it. Refuses a block that does not exist (`missing`), a
 * block locked in place (`locked`), a frame, whose sides hold its name and handles (`bad_block`),
 * and a copy that would land past the edge of the board (`invalid`).
 */
export function planAddConnected(input: AddConnectedInput, board: Board): BoardOperation[] {
  const { source, definition } = copiableSource(input.id, board);
  // A spot is taken by a card or a shape there; a frame's inside is free board.
  const taken = (rect: QuickRect) =>
    board.blocksOverlapping(rect).some((id) =>
      blockDefinition(board.block(id)?.kind)?.canContain !== true
    );
  const place = quickCreatePlace(source, input.side, taken);
  if (!onBoard(place)) {
    throw new CommandError("invalid", "the copy would land past the edge of the board");
  }
  const made = new Set<string>();
  const newId = (prefix: "b" | "c") => {
    const id = newCopyId(
      prefix,
      (one) => made.has(one) || board.hasBlock(one) || board.hasConnector(one),
    );
    made.add(id);
    return id;
  };
  // The copy stays in the block's frame when it fits there; otherwise it is on the board.
  const frame = source.parent === null ? undefined : board.block(source.parent);
  const parent = frame !== undefined && inside(place, frame) ? frame.id : null;
  const id = newId("b");
  // The copy of a map root carries neither its mark nor its layout.
  const copiedStyle = Object.fromEntries(
    Object.entries(source.style).filter(([key]) => !MAP_KEYS.includes(key)),
  );
  const add: BoardOperation = {
    action: "add",
    block: {
      id,
      kind: source.kind,
      ...place,
      title: definition.defaultTitle([]),
      // The copy of a map root is an ordinary block: a root is only made by the mind map commands.
      ...(Object.keys(copiedStyle).length === 0 ? {} : { style: copiedStyle }),
      ...(parent === null ? {} : { parent }),
      ...(source.target === undefined ? {} : { target: source.target }),
      // A drawing's copy draws the same line (ADR-0106).
      ...(source.points === undefined ? {} : { points: source.points }),
      // An image's copy shows the same picture (ADR-0117).
      ...(source.image === undefined ? {} : { image: source.image }),
      // A link card's copy stands for the same address (ADR-0120).
      ...(source.href === undefined || definition.fields.linkCard !== true
        ? {}
        : { href: source.href }),
    },
  };
  if (input.connect === false) return [add];
  return [add, {
    action: "connect",
    id: newId("c"),
    from: source.id,
    to: id,
    fromAnchor: input.side,
    toAnchor: facingBack(input.side),
    style: { shape: newLineShape(board), ...input.line },
  }];
}
