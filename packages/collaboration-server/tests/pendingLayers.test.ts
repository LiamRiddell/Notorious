/**
 * @module
 * The layer rules of the board actor (#135, ADR-0134), which hold whether the layers plugin is on
 * or off (ADR-0377): `PendingLayers` reads the earlier edits of one command, so a layer unlocked
 * or removed first frees its blocks and a block added or framed onto a locked layer is refused;
 * and raw layer edits through the server put a block on a layer removed first, hide Default or
 * remove Default, each refused by name. The layers plugin's commands are tested through the app's
 * composition (`apps/desktop/tests/layersOnTheBoard.test.ts`).
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import { type BoardOperation, DEFAULT_LAYER, DEFAULT_LAYER_ID } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { PendingLayers } from "../src/pendingLayers.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000PND";

/**
 * A server with one empty board and an agent subscribed, and how to send it a request.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const agent = new CollaborationClient(clientEnd);
  const hello = agent.hello({ kind: "agent", name: "Agent 1" });
  await settle();
  await hello;
  const subscribed = agent.subscribe(BOARD);
  await settle();
  await subscribed;
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  return { agent, send };
}

Deno.test("raw layer edits: a block put on a layer removed first, Default hidden or removed", async () => {
  const { agent, send } = await setup();
  const sticky = { id: "a", kind: "sticky" as const, x: 0, y: 0, w: 200, h: 200 };
  const layer = { id: "ideas", name: "Ideas", z: "V1", hidden: false, locked: false };
  const made = await send(agent.command(BOARD, [
    { action: "add", block: sticky },
    { action: "layer", layer },
  ]));
  assert(made.type === "done", JSON.stringify(made));
  const removed = await send(agent.command(BOARD, [{ action: "layerRemove", id: "ideas" }]));
  assert(removed.type === "done", JSON.stringify(removed));
  const late = await send(
    agent.command(BOARD, [{ action: "blockLayer", id: "a", layer: "ideas" }]),
  );
  assert(late.type === "refused" && late.code === "missing", JSON.stringify(late));
  const hide = await send(agent.command(BOARD, [{
    action: "layer",
    layer: { ...DEFAULT_LAYER, hidden: true },
  }]));
  assert(hide.type === "refused" && hide.code === "invalid", JSON.stringify(hide));
  const gone = await send(agent.command(BOARD, [{ action: "layerRemove", id: DEFAULT_LAYER_ID }]));
  assert(gone.type === "refused" && gone.code === "invalid", JSON.stringify(gone));
});
/**
 * A board with stickies a and b, frame f holding a, and layers Open and Shut (locked).
 */
function pendingBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 600, h: 400 });
  board.addBlock({ id: "a", kind: "sticky", x: 10, y: 10, w: 9, h: 9, parent: "f" });
  board.addBlock({ id: "b", kind: "sticky", x: 900, y: 0, w: 9, h: 9 });
  board.setLayer({ id: "open", name: "Open", z: "V1", hidden: false, locked: false });
  board.setLayer({ id: "shut", name: "Shut", z: "V2", hidden: false, locked: true });
  board.setBlockLayer("f", "shut");
  board.commit();
  return board;
}

/**
 * Checks `edits` in order as one command, answering each refusal's code or null.
 */
function codes(board: Board, edits: readonly BoardOperation[]): (string | null)[] {
  const parents = new Map<string, string | null>();
  const pending = new PendingLayers(board, {
    exists: (id) => parents.has(id) || board.hasBlock(id),
    parentOf: (id) => parents.has(id) ? parents.get(id) ?? null : board.parentOf(id),
  }, edits);
  return edits.map((edit, at) => {
    const refusal = pending.refusal(edit, at);
    pending.record(edit);
    if (edit.action === "add") parents.set(edit.block.id, edit.block.parent ?? null);
    if (edit.action === "parent") parents.set(edit.id, edit.parent);
    return refusal?.code ?? null;
  });
}

Deno.test("PendingLayers: the earlier edits of a command count", () => {
  const board = pendingBoard();
  const shut = present(board.layer("shut"), "shut");
  assertEquals(codes(board, [{ action: "move", id: "a", x: 1, y: 1 }]), ["locked_block"]);
  assertEquals(codes(board, [{ action: "move", id: "b", x: 1, y: 1 }]), [null]);
  assertEquals(
    codes(board, [
      { action: "layer", layer: { ...shut, locked: false } },
      { action: "move", id: "a", x: 1, y: 1 },
    ]),
    [null, null],
  );
  assertEquals(
    codes(board, [{ action: "layerRemove", id: "shut" }, { action: "move", id: "a", x: 1, y: 1 }]),
    [null, null],
    "a removed layer's blocks are on Default",
  );
  // A block added onto a layer, then moved: the add is refused onto Shut, allowed onto Open.
  const sticky = { id: "c", kind: "sticky" as const, x: 0, y: 0, w: 9, h: 9 };
  assertEquals(codes(board, [{ action: "add", block: { ...sticky, layer: "shut" } }]), [
    "locked_block",
  ]);
  assertEquals(
    codes(board, [
      { action: "add", block: { ...sticky, layer: "open" } },
      { action: "blockLayer", id: "c", layer: "shut" },
    ]),
    [null, "locked_block"],
  );
  // Out of the frame on Shut, b is free again, and a block put back in is refused.
  assertEquals(codes(board, [{ action: "parent", id: "b", parent: "f" }]), ["locked_block"]);
  // An unknown block is no block: the board's own check names it.
  assertEquals(codes(board, [{ action: "move", id: "zz", x: 1, y: 1 }]), [null]);
});

Deno.test("PendingLayers: a board with no locked layer reads nothing", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 9, h: 9 });
  let reads = 0;
  const pending = new PendingLayers(board, {
    exists: () => {
      reads++;
      return true;
    },
    parentOf: () => {
      reads++;
      return null;
    },
  }, [{ action: "move", id: "a", x: 1, y: 1 }]);
  assertEquals(pending.refusal({ action: "move", id: "a", x: 1, y: 1 }, 0), null);
  assertEquals(reads, 0);
  // A parent loop is walked once.
  const looped = new PendingLayers(pendingBoard(), {
    exists: () => true,
    parentOf: (id) => (id === "x" ? "y" : "x"),
  }, []);
  assertEquals(looped.layerOf("x")?.id, DEFAULT_LAYER_ID);
});
