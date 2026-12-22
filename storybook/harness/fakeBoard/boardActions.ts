/**
 * @module
 *
 * What the fake board does for the scene through its own public methods only: the presses on a
 * card's marks, smart drawing's view of the board, the mind map walk and the quick create from a
 * connection dot. Each takes the board and answers as the app's board controller does.
 */
import { messageText } from "../../../packages/app/src/boardMessage.ts";
import {
  mapNodesAreDrawn,
  type SceneBlock,
  type SceneConnector,
  type SceneEvents,
} from "@notorious/canvas";
import type { ConnectorSide } from "@notorious/model/blocks";
import type { SmartInkHost } from "../../../packages/app/src/smartDrawing.ts";
import { addedRequest, addPlacement } from "../../../packages/app/src/editing/entryRequests.ts";
import type { AddPlacement } from "../../../packages/app/src/edits.ts";
import type { LastStyleMemory } from "../../../packages/app/src/lastStyles.ts";
import type { FakeBoard } from "./fakeBoard.ts";
import type { CommandDraft } from "./commandDraft.ts";

/**
 * The presses on a card's marks, each answered as the board controller answers it: a note's
 * header chevron folds or opens it (#777), a folded block's count unfolds it (#550), and a
 * reaction pill adds the person's reaction or takes it back (#232).
 */
export function markEvents(
  board: FakeBoard,
): Pick<SceneEvents, "toggleCollapsed" | "unfold" | "react"> {
  return {
    toggleCollapsed: (id, collapsed) =>
      void board.run([{
        command: collapsed ? "board.block.expand" : "board.block.collapse",
        input: { ids: [id] },
      }]),
    unfold: (id) =>
      void board.run([{ command: "board.block.fold", input: { ids: [id], folded: false } }]),
    react: (id, emoji, on) =>
      void board.run([{ command: "board.block.react", input: { id, emoji, on } }]),
  };
}

/**
 * What smart drawing needs of this board: its blocks and styles, its changes and its undo, the
 * message with the offer to keep the stroke.
 */
export function smartHost(board: FakeBoard): SmartInkHost {
  return {
    blocks: () => board.blocks(),
    styles: () => ({
      shape: board.lastStyles.blockStyle("shape"),
      line: board.lastStyles.lineStyle(),
    }),
    run: (calls) => board.run([...calls]),
    undoDepth: () => board.historySizes.undo,
    undo: () => board.history("undo"),
    say: (message) => board.say(messageText(message)),
    offer: (text, action) => board.say(text, action),
  };
}

/**
 * Whether `block` is a node of a mind map: the root, or a block a line from a node comes into
 * (the walk is bounded and a cycle ends it), as the scene tells (#1902).
 */
export function isMapNode(board: FakeBoard, block: string): boolean {
  // Not while the page draws no map nodes (mind maps held back, ADR-0549), as the scene.
  if (!mapNodesAreDrawn()) return false;
  let at = block;
  for (let step = 0; step < 64; step++) {
    if (board.block(at)?.style.mapRoot === true) return true;
    const into = board.connectors().find((line) => line.to === at);
    // A line that starts at a point and not at a block joins no node.
    if (into === undefined || typeof into.from !== "string") return false;
    at = into.from;
  }
  return false;
}

/**
 * Adds a connected copy of `block` on `side`, as a click on a connection dot does in the app
 * (#79): the copy selected and opened as an added block is.
 */
export function quickCreate(board: FakeBoard, block: string, side: ConnectorSide): void {
  const kind = board.block(block)?.kind;
  // The joining line takes the person's last line style (#200).
  const line = board.lastStyles.lineStyle();
  const input = {
    id: block,
    side,
    ...(Object.keys(line).length === 0 ? {} : { line }),
  };
  // A mind map's node shows plus circles in place of the dots, each adding a child that way.
  const mapNode = isMapNode(board, block);
  const call = mapNode
    ? { command: "board.mindmap.child", input: { id: block, side } }
    : { command: "board.block.add_connected", input };
  const [id] = board.runForCreated([call]) ?? [];
  if (id === undefined || kind === undefined) return;
  board.select([id]);
  // A mind map's new node opens for typing at once, so a tree is typed without the mouse.
  if (mapNode) {
    board.edit(id, null);
    return;
  }
  const request = addedRequest(kind);
  if (request !== null) board.edit(id, request);
}

/**
 * Where a block the add tool adds goes, its style the person's last for the kind under the
 * tool's own choice (#200), as the app's controller places it.
 */
export function placement(
  lastStyles: LastStyleMemory,
  choice: string | undefined,
  kind: string,
  width?: number,
  height?: number,
): AddPlacement {
  const placed = addPlacement(kind, true, width, height, choice);
  const style = { ...lastStyles.blockStyle(kind), ...placed.style };
  return Object.keys(style).length === 0 ? placed : { ...placed, style };
}

/**
 * The draft an undo or redo step works on: each block and connector of the step put back as it
 * was, and what they are now, kept for the step the other way.
 */
export function stepDraft(
  entry: {
    readonly before: ReadonlyMap<string, SceneBlock | undefined>;
    readonly lines: ReadonlyMap<string, SceneConnector | undefined>;
  },
  blocks: ReadonlyMap<string, SceneBlock>,
  connectors: ReadonlyMap<string, SceneConnector>,
): {
  readonly draft: CommandDraft;
  readonly now: Map<string, SceneBlock | undefined>;
  readonly linesNow: Map<string, SceneConnector | undefined>;
} {
  // The step puts each block back as it was, and keeps the blocks as they are now for the
  // step the other way.
  const draft: CommandDraft = {
    blocks: new Map(blocks),
    connectors: new Map(connectors),
    changedBlocks: new Set(),
    changedConnectors: new Set(),
    removedBlocks: new Set(),
  };
  const now = new Map<string, SceneBlock | undefined>();
  // Connectors the step brings back, and those it takes away, kept for the other way.
  const linesNow = new Map<string, SceneConnector | undefined>();
  for (const [id, line] of entry.lines) {
    linesNow.set(id, connectors.get(id));
    if (line === undefined) draft.connectors.delete(id);
    else {
      draft.connectors.set(id, line);
      draft.changedConnectors.add(id);
    }
  }
  for (const [id, block] of entry.before) {
    now.set(id, blocks.get(id));
    if (block === undefined) {
      if (draft.blocks.delete(id)) draft.removedBlocks?.add(id);
      continue;
    }
    draft.blocks.set(id, block);
    draft.changedBlocks.add(id);
  }
  // A connector whose end the step took away goes with it, as the core removes it.
  for (const [id, line] of draft.connectors) {
    const gone = [line.from, line.to].some((end) =>
      typeof end === "string" && !draft.blocks.has(end)
    );
    if (gone) draft.connectors.delete(id);
  }
  return { draft, now, linesNow };
}
