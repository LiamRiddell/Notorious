/**
 * @module
 * `board.connector.add_many` through the board actor (#525): a thousand blocks joined to one as
 * one change that one undo takes back whole; a rule refusal changes nothing and names the pair;
 * `skip_refused` draws the rest; 10,000 blocks are refused by name with nothing drawn; and
 * hostile ids are refused with the board unchanged.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * How many blocks the board holds beside the target: past the command's cap.
 */
const BLOCKS = 10_000;

/**
 * A server with a target `t`, blocks s0 to s9999 and one connector s0 to t, and a person.
 */
async function setup() {
  // The board is made before it opens, so 10,000 blocks cost no command each.
  const board = Board.create();
  board.addBlock({ id: "t", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  for (let i = 0; i < BLOCKS; i++) {
    board.addBlock({ id: `s${i}`, kind: "note", x: 400, y: i * 10, w: 20, h: 10 });
  }
  board.addConnector("first", "s0", "t");
  board.commit();
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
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
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  return { actor, person, send };
}

/**
 * The ids s1 to s`count`.
 */
function blocks(count: number): string[] {
  return Array.from({ length: count }, (_, at) => `s${at + 1}`);
}

Deno.test("add many: 1,000 connectors are one change, and one undo takes them all back", async () => {
  const { actor, person, send } = await setup();
  const before = actor.seq;
  const done = await send(person.run(BOARD, [
    { command: "board.connector.add_many", input: { from: blocks(1_000), to: "t" } },
  ]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(actor.board.connectors().size, 1_001);
  assertEquals(actor.seq, before + 1, "one change");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.connectors().size, 1);
});

Deno.test("add many: a rule refusal names the pair and changes nothing; skip_refused draws the rest", async () => {
  const { actor, person, send } = await setup();
  const input = { from: ["s0", "s1"], to: "t", refuse: ["repeat"] };
  const refused = await send(person.run(BOARD, [{ command: "board.connector.add_many", input }]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "invalid");
  assert(refused.message.includes("s0 to t: refused by repeat"), refused.message);
  assertEquals(actor.board.connectors().size, 1);
  const skipped = await send(person.run(BOARD, [
    { command: "board.connector.add_many", input: { ...input, skip_refused: true } },
  ]));
  assert(skipped.type === "done");
  assertEquals(actor.board.connectors().size, 2);
  // Everything left out: nothing changes.
  const again = await send(person.run(BOARD, [
    { command: "board.connector.add_many", input: { ...input, skip_refused: true } },
  ]));
  assert(again.type === "done" && again.seq === null);
});

Deno.test("hostile: 10,000 blocks, a block deleted by another writer and bad ids draw nothing", async () => {
  const { actor, person, send } = await setup();
  // Past the cap: refused by name with nothing drawn.
  const huge = await send(person.run(BOARD, [
    { command: "board.connector.add_many", input: { from: blocks(BLOCKS - 1), to: "t" } },
  ]));
  assertEquals(huge.type, "refused");
  const removed = await send(
    person.run(BOARD, [{ command: "board.block.remove", input: { id: "s5" } }]),
  );
  assert(removed.type === "done");
  const gone = await send(person.run(BOARD, [
    { command: "board.connector.add_many", input: { from: ["s4", "s5"], to: "t" } },
  ]));
  assert(gone.type === "refused");
  assertEquals(gone.code, "missing");
  // Hostile shapes: each is refused by the schema or the planner, and no connector is drawn.
  const inputs: unknown[] = [
    { from: [], to: "t" },
    { from: ["s1", "s1"], to: "t" },
    { from: "s1", to: "t" },
    { from: ["s1"], to: "t", extra: true },
    { from: ["s1"], to: "t", refuse: ["nonsense"] },
    { from: ["a b"], to: "t" },
    { from: ["s1"], to: "t‮" },
    JSON.parse('{"from":["s1"],"to":"t","__proto__":{"from":["s2"]}}'),
    ...PROTOTYPE_WORDS.flatMap((word) => [{ from: [word], to: "t" }, { from: ["s1"], to: word }]),
  ];
  for (const input of inputs) {
    const result = await send(person.run(BOARD, [{ command: "board.connector.add_many", input }]));
    assert(result.type === "refused", JSON.stringify(input).slice(0, 80));
  }
  assertEquals(actor.board.connectors().size, 1);
});
