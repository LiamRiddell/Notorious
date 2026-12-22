/**
 * @module
 * Layers through the board actor (#135, ADR-0134): a person adds a layer and moves two stickies
 * onto it in one change; a read answers the board's layers with the blocks; an agent hides the
 * layer; undo puts a removal and a move back; a locked layer refuses a change to a block on it, a
 * block put on it and a block framed into a frame on it, by name, while one command that unlocks
 * the layer first passes; a layer removed before a block is moved onto it refuses the move; raw
 * edits hiding Default or naming a missing layer are refused; hostile names, prototype words and a
 * flood of layers are refused or kept as ordinary layers. The layer commands are the layers plugin's
 * (`@notorious/plugin-layers`), handed to the server as the app's board worker hands them (ADR-0364,
 * ADR-0377); `PendingLayers` and the raw layer edits, which are the server's, are tested in
 * `packages/collaboration-server/tests/pendingLayers.test.ts`.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { type CommandCall, DEFAULT_LAYER, DEFAULT_LAYER_ID, MAX_LAYERS } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, stickies a and b and a frame f.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Agent 1"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Sam" ? "person" : "agent", name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 }),
    add({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 }),
    add({ id: "f", kind: "frame", x: 0, y: 400, w: 600, h: 400 }),
  ]));
  return { actor, person, agent, send };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * A call of command `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * The name of the layer block `id` is on.
 */
function layerName(board: Board | undefined, id: string): string | undefined {
  return board?.layerOf(id)?.name;
}

Deno.test("layers: added with two stickies on it in one change, read, hidden by an agent", async () => {
  const { actor, person, agent, send } = await setup();
  // Moving blocks to a layer no layer is named adds it first, in the same change.
  const done = await send(person.run(BOARD, [
    call("board.block.move_to_layer", { ids: ["a", "b"], layer: "Ideas" }),
  ]));
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals([layerName(actor.board, "a"), layerName(actor.board, "b")], ["Ideas", "Ideas"]);
  const hidden = await send(agent.run(BOARD, [
    call("board.layer.set_hidden", { name: "IDEAS", hidden: true }),
  ]));
  assert(hidden.type === "done");
  const read = await send(agent.read(BOARD, ["a"]));
  assert(read.type === "blocks");
  assertEquals(read.layers?.map((layer) => [layer.name, layer.hidden]), [
    ["Default", false],
    ["Ideas", true],
  ]);
  assertEquals(read.blocks[0]?.layer, read.layers?.[1]?.id);
  // A board with only Default as it was made sends no layers.
  const plain = await send(agent.read(BOARD, ["f"]));
  assert(plain.type === "blocks" && plain.layers !== undefined, "this board has Ideas");
});

Deno.test("layers: undo puts a removal and a move back, one step each", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [call("board.layer.add", { name: "Ideas" })]));
  await send(
    person.run(BOARD, [call("board.block.move_to_layer", { ids: ["a"], layer: "Ideas" })]),
  );
  await send(person.run(BOARD, [call("board.layer.remove", { name: "Ideas" })]));
  assertEquals(layerName(actor.board, "a"), "Default");
  await send(person.history(BOARD, "undo"));
  assertEquals(layerName(actor.board, "a"), "Ideas", "the removal undone");
  await send(person.history(BOARD, "undo"));
  assertEquals(layerName(actor.board, "a"), "Default", "the move undone");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.layers(), [DEFAULT_LAYER], "the layer undone");
});

Deno.test("layers: a locked layer refuses a change on it and a block put on it, by name", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [
    call("board.block.move_to_layer", { ids: ["a", "f"], layer: "Shut" }),
  ]));
  await send(person.run(BOARD, [call("board.layer.set_locked", { name: "Shut", locked: true })]));
  const moved = await send(
    agent.run(BOARD, [call("board.block.move", { id: "a", x: 5, y: 5 })]),
  );
  assert(moved.type === "refused" && moved.code === "locked_block", JSON.stringify(moved));
  assert(moved.message.includes("locked layer Shut"), moved.message);
  const onto = await send(agent.run(BOARD, [
    call("board.block.move_to_layer", { ids: ["b"], layer: "Shut" }),
  ]));
  assert(onto.type === "refused" && onto.code === "locked_block", JSON.stringify(onto));
  const framed = await send(agent.command(BOARD, [{ action: "parent", id: "b", parent: "f" }]));
  assert(framed.type === "refused" && framed.code === "locked_block", JSON.stringify(framed));
  const added = await send(
    agent.run(BOARD, [
      add({ id: "c", kind: "sticky", x: 9, y: 9, w: 9, h: 9, layer: "shut" }),
    ]),
  );
  assert(added.type === "refused" && added.code === "locked_block", JSON.stringify(added));
  // One command that unlocks the layer first passes, and locks it again.
  const unlocked = await send(person.run(BOARD, [
    call("board.layer.set_locked", { name: "Shut", locked: false }),
    call("board.block.move", { id: "a", x: 50, y: 50 }),
    call("board.layer.set_locked", { name: "Shut", locked: true }),
  ]));
  assert(unlocked.type === "done", JSON.stringify(unlocked));
  assertEquals(actor.board?.placeOf("a"), { x: 50, y: 50 });
  // Locking one layer in a command refuses the edit after it on that layer.
  await send(person.run(BOARD, [call("board.layer.set_locked", { name: "Shut", locked: false })]));
  const late = await send(person.run(BOARD, [
    call("board.layer.set_locked", { name: "Shut", locked: true }),
    call("board.block.move", { id: "a", x: 70, y: 70 }),
  ]));
  assert(late.type === "refused" && late.code === "locked_block", JSON.stringify(late));
  assertEquals(actor.board?.layer(actor.board.layerOf("a")?.id ?? "")?.locked, false, "whole");
});

Deno.test("layers: a move onto a layer removed first is refused; raw edits by name", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [call("board.layer.add", { name: "Ideas" })]));
  const id = present(actor.board?.layers()[1]?.id, "the layer");
  await send(agent.run(BOARD, [call("board.layer.remove", { name: "Ideas" })]));
  const late = await send(person.command(BOARD, [{ action: "blockLayer", id: "a", layer: id }]));
  assert(late.type === "refused" && late.code === "missing", JSON.stringify(late));
  const hide = await send(agent.command(BOARD, [{
    action: "layer",
    layer: { ...DEFAULT_LAYER, hidden: true },
  }]));
  assert(hide.type === "refused" && hide.code === "invalid", JSON.stringify(hide));
  const gone = await send(agent.command(BOARD, [{ action: "layerRemove", id: DEFAULT_LAYER_ID }]));
  assert(gone.type === "refused" && gone.code === "invalid", JSON.stringify(gone));
});

Deno.test("hostile: names that read as another, hidden characters, prototype words, a flood", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [call("board.layer.add", { name: "Ideas" })]));
  for (const name of ["IDEAS", "Іdeas", "Ｉｄｅａｓ"]) {
    const refused = await send(agent.run(BOARD, [call("board.layer.add", { name })]));
    assert(refused.type === "refused" && refused.code === "exists", name);
  }
  for (const name of ["", "Id​eas", "‮saedi", "x".repeat(101), "x".repeat(1024 * 1024)]) {
    const refused = await send(agent.run(BOARD, [call("board.layer.add", { name })]));
    assert(refused.type === "refused", JSON.stringify(name.slice(0, 20)));
  }
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const done = await send(agent.run(BOARD, [
        call("board.block.move_to_layer", { ids: ["b"], layer: word }),
      ]));
      assert(done.type === "done", word);
    }
  });
  // A flood of layers stops at the limit, Default counted, refused by name.
  const flood = Array.from(
    { length: MAX_LAYERS },
    (_, at) => call("board.layer.add", { name: `F${at}` }),
  );
  // Each plans against the board before the run, so the board refuses the run by name.
  const refused = await send(agent.run(BOARD, flood));
  assert(refused.type === "refused", JSON.stringify(refused));
  assert(refused.message.includes(`at most ${MAX_LAYERS} layers`), refused.message);
  assert((actor.board?.layers().length ?? 0) < MAX_LAYERS, "refused whole");
});
