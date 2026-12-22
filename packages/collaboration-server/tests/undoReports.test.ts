/**
 * @module
 * What an undo or redo tells its writer (#196), through the board actor with two people and an
 * agent: the blocks it changed that are still on the board, which the writer selects; who made
 * the later changes it left alone; and, when it is refused, who got in the way, by name.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { MAX_OPERATIONS, type ServerMessage } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000RDX";

/**
 * A server with one board, Ana, Cy and an agent subscribed, and stickies `ids` added by Ana in
 * one change, whose editing locks have ended.
 */
async function setup(ids: readonly string[] = ["x", "y", "z"]) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  // Ana, Cy and the agent Scout, each connected and subscribed before anything is sent.
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["person", "Cy"], ["agent", "Scout"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  // Each request is answered, then the writer's editing locks end, so the next may change it.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    const reply = await request;
    clock.advance(EDITING_IDLE_MS + 1);
    await settle();
    return reply;
  };
  const ana = present(clients[0], "Ana");
  const cy = present(clients[1], "Cy");
  const agent = present(clients[2], "agent");
  await send(ana.command(
    BOARD,
    ids.map((id, at) => ({
      action: "add" as const,
      block: { id, kind: "sticky", x: 0, y: at * 1_000, w: 200, h: 200, title: "", text: "" },
    })),
  ));
  return { actor, ana, cy, agent, send };
}

/**
 * The reply as done, failing the test when it was refused.
 */
function done(reply: ServerMessage): Extract<ServerMessage, { type: "done" }> {
  assert(reply.type === "done", `expected done, got ${JSON.stringify(reply)}`);
  return reply;
}

/**
 * The reply as refused, failing the test when it was done.
 */
function refused(reply: ServerMessage): Extract<ServerMessage, { type: "refused" }> {
  assert(reply.type === "refused", `expected refused, got ${JSON.stringify(reply)}`);
  return reply;
}

Deno.test("undo reports: undoing a move of three blocks names all three, and so does redo", async () => {
  const { ana, send } = await setup();
  await send(ana.command(BOARD, [
    { action: "move", id: "x", x: 10, y: 10 },
    { action: "move", id: "y", x: 20, y: 20 },
    { action: "move", id: "z", x: 30, y: 30 },
  ]));
  const undone = done(await send(ana.history(BOARD, "undo")));
  assertEquals([...(undone.touched ?? [])].sort(), ["x", "y", "z"]);
  assertEquals(undone.kept, undefined, "nothing of anyone else's was kept");
  const redone = done(await send(ana.history(BOARD, "redo")));
  assertEquals([...(redone.touched ?? [])].sort(), ["x", "y", "z"]);
});

Deno.test("undo reports: an ordinary write names no touched blocks", async () => {
  const { ana, send } = await setup();
  const moved = done(await send(ana.command(BOARD, [{ action: "move", id: "x", x: 1, y: 1 }])));
  assertEquals(moved.touched, undefined);
  assertEquals(moved.kept, undefined);
});

Deno.test("undo reports: undoing an addition touches nothing left; redo names what came back", async () => {
  const { ana, send } = await setup();
  const undone = done(await send(ana.history(BOARD, "undo")));
  assertEquals(undone.touched, [], "the blocks are gone, so nothing is selected");
  const redone = done(await send(ana.history(BOARD, "redo")));
  assertEquals(redone.touched, ["x", "y", "z"]);
});

Deno.test("undo reports: undoing a removal names the blocks put back", async () => {
  const { ana, send } = await setup();
  await send(ana.command(BOARD, [{ action: "remove", id: "y" }]));
  const undone = done(await send(ana.history(BOARD, "undo")));
  assertEquals(undone.touched, ["y"]);
});

Deno.test("undo reports: a field someone changed since is kept, and the answer names them", async () => {
  const { actor, ana, cy, send } = await setup();
  await send(ana.command(BOARD, [
    { action: "move", id: "x", x: 10, y: 10 },
    { action: "move", id: "y", x: 20, y: 20 },
  ]));
  await send(cy.command(BOARD, [{ action: "move", id: "x", x: 50, y: 50 }]));
  const undone = done(await send(ana.history(BOARD, "undo")));
  assertEquals(undone.kept, ["Cy"]);
  assertEquals(undone.touched, ["y"], "only the block the undo set back");
  assertEquals(actor.board.placeOf("x"), { x: 50, y: 50 });
  assertEquals(actor.board.placeOf("y"), { x: 0, y: 1_000 });
});

Deno.test("undo reports: an agent's later change is kept under the agent's name", async () => {
  const { ana, agent, send } = await setup();
  await send(ana.command(BOARD, [
    { action: "move", id: "x", x: 10, y: 10 },
    { action: "move", id: "y", x: 20, y: 20 },
  ]));
  await send(agent.command(BOARD, [{ action: "move", id: "y", x: 70, y: 70 }]));
  const undone = done(await send(ana.history(BOARD, "undo")));
  assertEquals(undone.kept, ["Scout"]);
});

Deno.test("undo reports: two people's later changes are both named, once each", async () => {
  const { ana, cy, agent, send } = await setup();
  await send(ana.command(BOARD, [
    { action: "move", id: "x", x: 10, y: 10 },
    { action: "move", id: "y", x: 20, y: 20 },
    { action: "move", id: "z", x: 30, y: 30 },
  ]));
  await send(cy.command(BOARD, [{ action: "move", id: "x", x: 50, y: 50 }]));
  await send(agent.command(BOARD, [{ action: "move", id: "y", x: 70, y: 70 }]));
  await send(cy.command(BOARD, [{ action: "move", id: "y", x: 80, y: 80 }]));
  const undone = done(await send(ana.history(BOARD, "undo")));
  assertEquals(undone.kept, ["Cy"], "y's latest writer is Cy too, named once");
  assertEquals(undone.touched, ["z"]);
});

Deno.test("undo reports: the undoer's own later change is not someone else's", async () => {
  const { ana, cy, send } = await setup();
  await send(ana.command(BOARD, [{ action: "move", id: "x", x: 10, y: 10 }]));
  await send(cy.command(BOARD, [{ action: "move", id: "x", x: 50, y: 50 }]));
  // Ana's own later title edit makes her x's latest writer; Cy is still the one named.
  await send(ana.command(BOARD, [{ action: "title", id: "x", title: "Mine" }]));
  await send(ana.history(BOARD, "undo"));
  const move = refused(await send(ana.history(BOARD, "undo")));
  assertEquals(move.message, "can't undo: Cy changed it since");
});

Deno.test("undo reports: a move of a block someone removed is refused naming them, then skipped", async () => {
  const { actor, ana, cy, send } = await setup();
  await send(ana.command(BOARD, [{ action: "move", id: "x", x: 10, y: 10 }]));
  await send(cy.command(BOARD, [{ action: "remove", id: "x" }]));
  const refusal = refused(await send(ana.history(BOARD, "undo")));
  assertEquals(refusal.code, "missing");
  assertEquals(refusal.message, "can't undo: Cy removed that block");
  assertEquals(refusal.history, { undo: 1, redo: 0 }, "the step is dropped");
  // The next undo reaches the adding: the stickies Cy left go, and x stays removed.
  const before = done(await send(ana.history(BOARD, "undo")));
  assertEquals(before.touched, []);
  assertEquals([actor.board.hasBlock("x"), actor.board.hasBlock("y"), actor.board.hasBlock("z")], [
    false,
    false,
    false,
  ]);
});

Deno.test("undo reports: an empty stack still answers nothing to undo", async () => {
  const { cy, send } = await setup();
  const refusal = refused(await send(cy.history(BOARD, "undo")));
  assertEquals([refusal.code, refusal.message], ["missing", "nothing to undo"]);
  const redo = refused(await send(cy.history(BOARD, "redo")));
  assertEquals(redo.message, "nothing to redo");
});

Deno.test("undo reports: a retitle someone retitled again is refused naming them", async () => {
  const { ana, cy, send } = await setup(["x"]);
  await send(ana.command(BOARD, [{ action: "title", id: "x", title: "Ana's" }]));
  await send(cy.command(BOARD, [{ action: "title", id: "x", title: "Cy's" }]));
  const refusal = refused(await send(ana.history(BOARD, "undo")));
  assertEquals(refusal.message, "can't undo: Cy changed it since");
});

Deno.test("undo reports: typing someone deleted since is refused naming them", async () => {
  const { ana, cy, send } = await setup(["x"]);
  await send(ana.command(BOARD, [{ action: "insert", id: "x", at: 0, text: "hello" }]));
  await send(cy.command(BOARD, [{ action: "delete", id: "x", at: 0, length: 5 }]));
  const refusal = refused(await send(ana.history(BOARD, "undo")));
  assertEquals([refusal.code, refusal.message], ["conflict", "can't undo: Cy changed it since"]);
});

Deno.test("undo reports: hostile: block ids naming inherited properties are named as any id", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      const { ana, cy, send } = await setup([word, `${word}-2`]);
      await send(ana.command(BOARD, [
        { action: "move", id: word, x: 10, y: 10 },
        { action: "move", id: `${word}-2`, x: 10, y: 10 },
      ]));
      await send(cy.command(BOARD, [{ action: "move", id: word, x: 50, y: 50 }]));
      const undone = done(await send(ana.history(BOARD, "undo")));
      assertEquals(undone.kept, ["Cy"], word);
      assertEquals(undone.touched, [`${word}-2`], word);
    }
  });
});

Deno.test("undo reports: undoing the largest command names every block it moved", async () => {
  const ids = Array.from({ length: MAX_OPERATIONS }, (_, at) => `s${at}`);
  const { ana, send } = await setup(ids);
  await send(ana.command(BOARD, ids.map((id) => ({ action: "move" as const, id, x: 5, y: 5 }))));
  const undone = done(await send(ana.history(BOARD, "undo")));
  assertEquals([...(undone.touched ?? [])].sort(), [...ids].sort());
});
