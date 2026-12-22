/**
 * @module
 * `board.connectors.remove` through the board actor (#44): 10,000 connectors removed as one
 * change, which one undo brings back whole; a connector that does not exist refuses the whole
 * change by name; and hostile inputs are refused by schema with nothing removed.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { BATCH_MS, CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * How many connectors the board holds: as many as one removal takes.
 */
const CONNECTORS = 10_000;

/**
 * A server with a board of two notes joined by CONNECTORS connectors, and a person subscribed.
 */
async function setup() {
  // The board is made before it opens, so 10,000 connectors cost no command each.
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100 });
  for (let i = 0; i < CONNECTORS; i++) board.addConnector(`c${i}`, "a", "b");
  board.commit();
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, board);
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const person = new CollaborationClient(clientEnd);
  const hello = person.hello({ kind: "person", name: "Sam" });
  await settle();
  await hello;
  const subscribed = person.subscribe(BOARD);
  await settle();
  await subscribed;
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  return { actor, person, send };
}

Deno.test("connectors remove: 10,000 connectors go as one change, and one undo brings them back", async () => {
  const { actor, person, send } = await setup();
  const ids = Array.from({ length: CONNECTORS }, (_, at) => `c${at}`);
  const before = actor.seq;
  const done = await send(person.run(BOARD, [
    { command: "board.connectors.remove", input: { ids } },
  ]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(actor.board.connectors().size, 0);
  assertEquals(actor.seq, before + 1, "one change");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.connectors().size, CONNECTORS);
  assertEquals(present(actor.board.connector("c9999")).to, "b");
});

Deno.test("hostile: a missing connector refuses the whole removal, and bad inputs are refused", async () => {
  const { actor, person, send } = await setup();
  const missing = await send(person.run(BOARD, [
    { command: "board.connectors.remove", input: { ids: ["c1", "gone"] } },
  ]));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  const inputs: unknown[] = [
    { ids: [] },
    { ids: ["c1", "c1"] },
    { ids: "c1" },
    { ids: Array.from({ length: CONNECTORS + 1 }, (_, at) => `c${at}`) },
    { ids: ["c1"], extra: true },
    { ids: ["a b"] },
    JSON.parse('{"ids":["c1"],"__proto__":{"ids":["c2"]}}'),
    ...PROTOTYPE_WORDS.map((word) => ({ ids: [word] })),
  ];
  for (const input of inputs) {
    const refused = await send(person.run(BOARD, [{ command: "board.connectors.remove", input }]));
    assertEquals(refused.type, "refused", JSON.stringify(input).slice(0, 80));
  }
  assertEquals(actor.board.connectors().size, CONNECTORS);
});
