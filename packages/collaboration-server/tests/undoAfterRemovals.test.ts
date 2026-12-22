/**
 * @module
 * Undoing and redoing after someone else removed what a step touches (#196, #839), through the
 * board actor with two people and an agent. A removal undone brings its block back even when the
 * block at the other end of one of its connectors was removed since: the connector is left out
 * and the answer names whose removal was kept. A connector someone removed already is done, as a
 * block someone removed already is. A step left with nothing it can do is refused naming who
 * removed the block or the connector, in words, never by the number of an edit. Redo follows the
 * same rules, and every replica agrees.
 */
import "#sticky-kind";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation, CommandCall, ServerMessage } from "@notorious/protocol";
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
 * A server with one board and Ana, Cy and the agent Scout subscribed, each with a replica of the
 * board, and stickies `ids` added by Ana in one change, whose editing locks have ended.
 */
async function setup(ids: readonly string[] = ["x", "y"]) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  const replicas: Board[] = [];
  for (const [kind, name] of [["person", "Ana"], ["person", "Cy"], ["agent", "Scout"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    replicas.push(await subscribed);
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
  await send(ana.command(BOARD, ids.map((id, at) => add(id, at * 1_000))));
  // Every replica reads the same blocks and connectors as the actor.
  const agree = async (what = "") => {
    await send(Promise.resolve());
    for (const replica of replicas) {
      assertEquals(replica.blocks(), actor.board.blocks(), what);
      assertEquals(replica.connectors(), actor.board.connectors(), what);
    }
  };
  return { actor, ana, cy, agent, send, agree };
}

/**
 * The edit that adds sticky `id` at x 0 and a given y.
 */
function add(id: string, y: number): BoardOperation {
  return {
    action: "add",
    block: { id, kind: "sticky", x: 0, y, w: 200, h: 200, title: "", text: "" },
  };
}

/**
 * A call of a registered command.
 */
function call(command: string, input: unknown): CommandCall {
  return { command, input };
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

/**
 * Text a person should never read in a refusal of their undo or redo: an edit's number, a raw
 * JavaScript error, an internal name or a value printed by mistake.
 */
const INTERNAL = /edit \d|\(edit|\[object|Error\b|undefined|NaN|eval_failed/;

Deno.test("undo after removals: a removal undone comes back when its connector's other end was removed since (#839)", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(cy.command(BOARD, [{ action: "insert", id: "y", at: 0, text: "Cy's plan" }]));
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  await send(cy.run(BOARD, [call("board.block.remove", { id: "y" })]));
  await send(ana.run(BOARD, [call("board.block.remove", { id: "x" })]));
  const undone = done(await send(cy.history(BOARD, "undo")));
  assertEquals(actor.board.block("y")?.text, "Cy's plan");
  assertFalse(actor.board.hasConnector("c"), "the connector to x, which Ana removed, stays out");
  assertEquals(undone.touched, ["y"]);
  assertEquals(undone.kept, ["Ana"], "Kept Ana's later change");
  await agree();
  // Ana's own undo brings x back; the connector went with y before she removed x.
  done(await send(ana.history(BOARD, "undo")));
  assert(actor.board.hasBlock("x"));
  assertFalse(actor.board.hasConnector("c"));
  await agree();
});

Deno.test("undo after removals: redo of that undo removes the block again, and undo brings it back again", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  await send(cy.run(BOARD, [call("board.block.remove", { id: "y" })]));
  await send(ana.run(BOARD, [call("board.block.remove", { id: "x" })]));
  done(await send(cy.history(BOARD, "undo")));
  const redone = done(await send(cy.history(BOARD, "redo")));
  assertFalse(actor.board.hasBlock("y"));
  assertEquals(redone.kept, undefined, "the redo left nothing of anyone else's out");
  done(await send(cy.history(BOARD, "undo")));
  assert(actor.board.hasBlock("y"));
  await agree();
});

Deno.test("undo after removals: the other order: the removal of the first end undone after the second end went", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  await send(ana.run(BOARD, [call("board.block.remove", { id: "x" })]));
  await send(cy.run(BOARD, [call("board.block.remove", { id: "y" })]));
  const undone = done(await send(ana.history(BOARD, "undo")));
  assert(actor.board.hasBlock("x"));
  assertFalse(actor.board.hasConnector("c"));
  assertEquals(undone.kept, ["Cy"]);
  await agree();
});

Deno.test("undo after removals: a connector both ends of which are put back by the step comes back", async () => {
  const { actor, ana, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  await send(ana.command(BOARD, [{ action: "remove", id: "x" }, { action: "remove", id: "y" }]));
  const undone = done(await send(ana.history(BOARD, "undo")));
  assert(actor.board.hasConnector("c"));
  assertEquals(undone.kept, undefined);
  await agree();
});

Deno.test("undo after removals: a connector with a free end comes back with its block", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [
    call("board.connector.add", { id: "c", from: "x", to: { x: 900, y: 900 } }),
  ]));
  await send(ana.run(BOARD, [call("board.block.remove", { id: "x" })]));
  await send(cy.run(BOARD, [call("board.block.remove", { id: "y" })]));
  done(await send(ana.history(BOARD, "undo")));
  assert(actor.board.hasConnector("c"), "a point on the board is never removed");
  await agree();
});

Deno.test("undo after removals: undoing a connector someone removed is refused naming them, then skipped", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  await send(cy.run(BOARD, [call("board.connector.remove", { id: "c" })]));
  const refusal = refused(await send(ana.history(BOARD, "undo")));
  assertEquals(
    [refusal.code, refusal.message],
    ["missing", "can't undo: Cy removed that connector"],
  );
  assertEquals(refusal.history, { undo: 1, redo: 0 }, "the step is dropped");
  done(await send(ana.history(BOARD, "undo")));
  assertEquals([actor.board.hasBlock("x"), actor.board.hasBlock("y")], [false, false]);
  await agree();
});

Deno.test("undo after removals: a connector that went with a block someone removed names them", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  await send(cy.run(BOARD, [call("board.block.remove", { id: "x" })]));
  const refusal = refused(await send(ana.history(BOARD, "undo")));
  assertEquals(refusal.message, "can't undo: Cy removed that connector");
  // Cy's undo puts x back with the connector, since y is still there.
  done(await send(cy.history(BOARD, "undo")));
  assert(actor.board.hasConnector("c"));
  await agree();
});

Deno.test("undo after removals: a connector removal undone after an end was removed names who removed it", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  await send(ana.run(BOARD, [call("board.connector.remove", { id: "c" })]));
  await send(cy.run(BOARD, [call("board.block.remove", { id: "y" })]));
  const refusal = refused(await send(ana.history(BOARD, "undo")));
  assertEquals(
    [refusal.code, refusal.message],
    ["missing", "can't undo: Cy removed that block"],
  );
  assertFalse(actor.board.hasConnector("c"));
  await agree();
});

Deno.test("undo after removals: redo of a removal whose connector someone removed since removes the block", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  await send(ana.run(BOARD, [call("board.block.remove", { id: "x" })]));
  done(await send(ana.history(BOARD, "undo")));
  await send(cy.run(BOARD, [call("board.connector.remove", { id: "c" })]));
  const redone = done(await send(ana.history(BOARD, "redo")));
  assertFalse(actor.board.hasBlock("x"));
  assertEquals(redone.touched, []);
  await agree();
});

Deno.test("undo after removals: redo of a connector someone removed since is refused naming them", async () => {
  const { ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.connector.add", { id: "c", from: "x", to: "y" })]));
  done(await send(ana.history(BOARD, "undo")));
  done(await send(ana.history(BOARD, "redo")));
  done(await send(ana.history(BOARD, "undo")));
  await send(cy.run(BOARD, [call("board.block.remove", { id: "y" })]));
  const refusal = refused(await send(ana.history(BOARD, "redo")));
  assertEquals(refusal.message, "can't redo: Cy removed that block");
  await agree();
});

Deno.test("undo after removals: a block put back over one someone added under its id is refused in words", async () => {
  const { actor, ana, cy, send, agree } = await setup();
  await send(ana.run(BOARD, [call("board.block.remove", { id: "x" })]));
  await send(cy.command(BOARD, [add("x", 9_000)]));
  const refusal = refused(await send(ana.history(BOARD, "undo")));
  assertEquals([refusal.code, refusal.message], ["exists", "can't undo: block x exists"]);
  assertEquals(actor.board.placeOf("x"), { x: 0, y: 9_000 }, "Cy's block stays as Cy added it");
  await agree();
});

Deno.test("undo after removals: hostile: prototype names as block and connector ids", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      const { actor, ana, cy, send, agree } = await setup([word, `${word}-2`]);
      // The connector shares its id with a block: a connector's writers are kept apart.
      await send(ana.run(BOARD, [
        call("board.connector.add", { id: word, from: word, to: `${word}-2` }),
      ]));
      await send(cy.run(BOARD, [call("board.block.remove", { id: `${word}-2` })]));
      await send(ana.run(BOARD, [call("board.block.remove", { id: word })]));
      const undone = done(await send(cy.history(BOARD, "undo")));
      assertEquals(undone.kept, ["Ana"], word);
      assert(actor.board.hasBlock(`${word}-2`), word);
      assertFalse(actor.board.hasConnector(word), word);
      await agree(word);
    }
  });
});

/**
 * A seeded generator of whole numbers below a bound.
 */
function seeded(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % below;
  };
}

/**
 * The ids the sweep draws from: the prototype names first, then plain ones, shared by blocks
 * and connectors so a connector often has a block's id.
 */
const SWEEP_IDS = [
  ...PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each)).slice(0, 3),
  "p",
  "q",
  "r",
  "s",
];

/**
 * One writer's request in the sweep, chosen by `choice` below 7: add a sticky, draw a connector,
 * remove a block or a connector, undo (three times as likely) or redo. Ids are drawn by `pick`.
 */
function sweepRequest(
  writer: CollaborationClient,
  choice: number,
  pick: () => string,
  y: number,
): Promise<ServerMessage> {
  if (choice === 0) return writer.command(BOARD, [add(pick(), y)]);
  if (choice === 1) {
    const input = { id: pick(), from: pick(), to: pick() };
    return writer.run(BOARD, [call("board.connector.add", input)]);
  }
  if (choice === 2) return writer.run(BOARD, [call("board.block.remove", { id: pick() })]);
  if (choice === 3) return writer.run(BOARD, [call("board.connector.remove", { id: pick() })]);
  return writer.history(BOARD, choice === 6 ? "redo" : "undo");
}

/**
 * Fails the test when a refused undo or redo tells the person anything but a step in words.
 */
function expectInWords(reply: ServerMessage, where: string): void {
  if (reply.type !== "refused") return;
  assertFalse(INTERNAL.test(reply.message), `${where}: ${reply.message}`);
  assert(
    /^(can't (undo|redo): |nothing to (undo|redo)$)/.test(reply.message),
    `${where}: ${reply.message}`,
  );
}

Deno.test("undo after removals: sweep: writers adding, connecting, removing, undoing and redoing never meet an internal refusal", async () => {
  await expectPrototypeUntouched(async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const random = seeded(seed);
      const { actor, ana, cy, agent, send, agree } = await setup(SWEEP_IDS.slice(0, 5));
      const writers = [ana, cy, agent];
      const pick = () => present(SWEEP_IDS[random(SWEEP_IDS.length)], "id");
      // Sixty requests from writers chosen at random; every answer is done or refused, never
      // a thrown error, and every few steps each replica is checked against the actor.
      for (let step = 0; step < 60; step++) {
        const writer = present(writers[random(writers.length)], "writer");
        const where = `seed ${seed}, step ${step}`;
        const choice = random(7);
        const reply = await send(sweepRequest(writer, choice, pick, step * 300));
        assert(reply.type === "done" || reply.type === "refused", where);
        if (choice >= 4) expectInWords(reply, where);
        if (step % 10 === 0) await agree(where);
      }
      await agree(`seed ${seed}`);
      assert(actor.board.blocks().size <= SWEEP_IDS.length);
    }
  });
});
