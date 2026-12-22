/**
 * A read answers at most MAX_READ_BLOCKS connectors, as it does blocks (#479): a read of the whole
 * board, or of blocks with their contents, on a board holding more connectors than that answers
 * the first that many in the board's order, a reply every reader's schema takes, rather than
 * every connector in one unbounded message.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { MAX_READ_BLOCKS, readServerMessage } from "@notorious/protocol";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { firstOf } from "../src/readViews.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000RDC";

/**
 * A board holding a note `n1` and `count` connectors from it to free points.
 */
function boardWith(count: number): Board {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  for (let index = 0; index < count; index++) {
    board.addConnector(`c${index}`, "n1", { x: 500, y: index }, "", "a0");
  }
  return board;
}

/**
 * A person reading `board` through the server.
 */
async function reader(board: Board) {
  const server = new CollaborationServer({ clock: new SimulatedClock(), scheduleWork: AT_ONCE });
  server.openBoard(BOARD, board);
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const hello = client.hello({ kind: "person", name: "Sam" });
  await settle();
  await hello;
  const subscribed = client.subscribe(BOARD);
  await settle();
  await subscribed;
  return { server, person: present(client, "person") };
}

Deno.test("read caps: past the cap, a whole-board or contents read answers MAX_READ_BLOCKS connectors", async () => {
  const { server, person } = await reader(boardWith(MAX_READ_BLOCKS + 1));
  const whole = person.read(BOARD, null);
  const contents = person.read(BOARD, ["n1"], true);
  await settle();
  for (const reply of [await whole, await contents]) {
    assert(reply.type === "blocks", reply.type);
    assertEquals(reply.connectors.length, MAX_READ_BLOCKS);
    assertEquals(reply.connectors[0]?.id, "c0", "the first in the board's order");
    assertEquals(reply.blocks.map((block) => block.id), ["n1"]);
    // The reply is one every reader's schema takes.
    assert(readServerMessage(JSON.parse(JSON.stringify(reply))).ok);
  }
  server.close();
});

Deno.test("read caps: under the cap, every connector is answered as before", async () => {
  const { server, person } = await reader(boardWith(3));
  const whole = person.read(BOARD, null);
  const named = person.read(BOARD, ["n1"]);
  await settle();
  const [all, some] = [await whole, await named];
  assert(all.type === "blocks" && some.type === "blocks");
  assertEquals(all.connectors.map((connector) => connector.id), ["c0", "c1", "c2"]);
  assertEquals(some.connectors, [], "named blocks without contents carry no connectors");
  server.close();
});

Deno.test("firstOf: keeps what it is told to, in order, and stops at the cap", () => {
  assertEquals(firstOf([], () => true), []);
  assertEquals(firstOf([1, 2, 3, 4], (item) => item % 2 === 0), [2, 4]);
  const exactly = Array.from({ length: MAX_READ_BLOCKS }, (_, index) => index);
  assertEquals(firstOf(exactly, () => true).length, MAX_READ_BLOCKS);
  assertEquals(firstOf([...exactly, -1], () => true).at(-1), MAX_READ_BLOCKS - 1);
  // An endless source is read only as far as the cap needs.
  let read = 0;
  function* endless() {
    for (;;) yield read++;
  }
  assertEquals(firstOf(endless(), () => true).length, MAX_READ_BLOCKS);
  assertEquals(read, MAX_READ_BLOCKS + 1);
});

Deno.test("hostile: prototype words as ids are kept as plain values", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(firstOf(PROTOTYPE_WORDS, () => true), [...PROTOTYPE_WORDS]);
    assertEquals(firstOf(PROTOTYPE_WORDS, (word) => word === "__proto__"), ["__proto__"]);
  });
});
