/**
 * @module
 * `board.block.arrange` and the stacking keys through the board actor (#187, #191, ADR-0070):
 * one arrange is one change and one undo step that puts every key back; an arrange that moves
 * nothing is answered with no change and no undo step; a block held by someone else refuses the
 * whole arrange, naming them, and a block locked in place refuses it with `locked_block`;
 * arranging a group moves its members as one run; hostile inputs and keys are refused by schema, a bad key with
 * `bad_z`; two writers arranging one block at once leave every replica in one order; and an
 * agent gets what a person gets. The command is the arranging plugin's
 * (`@notorious/plugin-arranging`), handed to the server as the app's board worker hands it
 * (ADR-0364).
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, drawOrder, MAX_ARRANGED } from "@notorious/model";
import { type CommandCall, parseClientMessage } from "@notorious/protocol";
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
 * A server with one board, a person and an agent subscribed, three overlapping stickies s1 to s3
 * from the bottom, a note n1 apart from them, a frame f1 under all and a connector c1.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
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
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add("s1", "sticky", 0),
    add("s2", "sticky", 50),
    add("s3", "sticky", 100),
    add("n1", "note", 5_000),
    add("f1", "frame", -100, 1_000),
    { command: "board.connector.add", input: { id: "c1", from: "s1", to: "n1" } },
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a block of a kind at x, 220 wide unless a size is given.
 */
function add(id: string, kind: string, x: number, size = 220): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind, x, y: 0, w: size, h: size } },
  };
}

/**
 * The call that arranges blocks.
 */
function arrange(blocks: readonly string[], to: string, connectors?: string[]): CommandCall {
  return {
    command: "board.block.arrange",
    input: { blocks, to, ...(connectors === undefined ? {} : { connectors }) },
  };
}

/**
 * A board's blocks in the order they draw, the lowest first.
 */
function order(board: Board | undefined): string[] {
  return board === undefined ? [] : drawOrder([...board.blocks().values()]);
}

Deno.test("arrange command: front, back, forward and backward, each one undo", async () => {
  const { actor, person, send } = await setup();
  assertEquals(order(actor.board), ["f1", "s1", "s2", "s3", "n1"]);
  const keysBefore = [...actor.board.blocks().values()].map((block) => block.z);
  assertEquals((await send(person.run(BOARD, [arrange(["s1"], "front")]))).type, "done");
  assertEquals(order(actor.board), ["f1", "s2", "s3", "n1", "s1"]);
  await send(person.history(BOARD, "undo"));
  assertEquals([...actor.board.blocks().values()].map((block) => block.z), keysBefore);
  await send(person.history(BOARD, "redo"));
  assertEquals(order(actor.board).at(-1), "s1");
  await send(person.run(BOARD, [arrange(["s1"], "back")]));
  assertEquals(order(actor.board), ["f1", "s1", "s2", "s3", "n1"]);
  // Forward from the bottom goes above s2, the next that overlaps; n1 sits apart.
  await send(person.run(BOARD, [arrange(["s1"], "forward")]));
  assertEquals(order(actor.board), ["f1", "s2", "s1", "s3", "n1"]);
  await send(person.run(BOARD, [arrange(["s3"], "backward")]));
  assertEquals(order(actor.board), ["f1", "s2", "s3", "s1", "n1"]);
  await send(person.history(BOARD, "undo"));
  assertEquals(order(actor.board), ["f1", "s2", "s1", "s3", "n1"]);
});

Deno.test("arrange command: nothing to move is done with no change and no undo step", async () => {
  const { actor, person, send, clock } = await setup();
  // A note far from everything, added last: it is on top and overlaps nothing.
  await send(person.run(BOARD, [add("lone", "note", 20_000)]));
  clock.advance(EDITING_IDLE_MS + 1);
  const before = actor.board.document.changeCount();
  for (const to of ["front", "forward", "backward"]) {
    const unchanged = await send(person.run(BOARD, [arrange(["lone"], to)]));
    assert(unchanged.type === "done", to);
    assertEquals(unchanged.seq, null, to);
  }
  assertEquals(actor.board.document.changeCount(), before);
  // The last change undone is still the note's, not an arrange that moved nothing.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.hasBlock("lone"), false);
  assertEquals(actor.board.hasBlock("s1"), true);
});

Deno.test("arrange command: a frame goes above frames and stays under every card", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [add("f2", "frame", 0, 1_000)]));
  assertEquals(order(actor.board).slice(0, 2), ["f1", "f2"]);
  await send(person.run(BOARD, [arrange(["f1", "s1"], "front")]));
  assertEquals(order(actor.board), ["f2", "f1", "s2", "s3", "n1", "s1"]);
});

Deno.test("arrange command: a connector arranges alone and every replica agrees", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const connector = () => present(actor.board.connector("c1")).z;
  const top = present(actor.board.block("n1")).z;
  assert(connector() > top, "a new connector goes above every card");
  await send(agent.run(BOARD, [arrange([], "back", ["c1"])]));
  assert(connector() < present(actor.board.block("s1")).z, "now under every card");
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(person.replica(BOARD)?.connector("c1")?.z, connector());
  assertEquals(agent.replica(BOARD)?.connector("c1")?.z, connector());
});

Deno.test("arrange command: a sticky held by someone else refuses the whole arrange", async () => {
  const { actor, person, agent, send } = await setup();
  const before = order(actor.board);
  assertEquals((await send(agent.lock(BOARD, ["s2"]))).type, "done");
  const refused = await send(person.run(BOARD, [arrange(["s1", "s2"], "front")]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked");
  assertEquals(refused.locks.map((lock) => lock.holder.name), ["Agent 1"]);
  assertEquals(order(actor.board), before);
});

Deno.test("arrange command: a block locked in place refuses the arrange, naming who", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const lock = { command: "board.block.lock", input: { ids: ["s2"] } };
  assertEquals((await send(person.run(BOARD, [lock]))).type, "done");
  // The person's editing hold on what they changed lapses, so the lock in place is what refuses.
  clock.advance(EDITING_IDLE_MS + 1);
  const before = order(actor.board);
  for (const writer of [agent, person]) {
    const refused = await send(writer.run(BOARD, [arrange(["s2"], "back")]));
    assert(refused.type === "refused");
    assertEquals(refused.code, "locked_block");
  }
  assertEquals(order(actor.board), before);
});

Deno.test("arrange command: arranging a group moves its members as one run", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [add("a", "sticky", 40_000), add("b", "sticky", 40_300)]));
  await send(agent.run(BOARD, [add("top", "sticky", 40_100)]));
  const group = { command: "board.block.group", input: { blocks: ["a", "b"], id: "g" } };
  await send(agent.run(BOARD, [group]));
  const mine = () => order(actor.board).filter((id) => ["a", "b", "g", "top"].includes(id));
  assertEquals(mine(), ["a", "b", "g", "top"]);
  await send(agent.run(BOARD, [arrange(["g"], "front")]));
  assertEquals(mine(), ["top", "a", "b", "g"]);
});

Deno.test("arrange command: an agent gets the person's result, and hostile inputs are refused", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [arrange(["s1"], "front")]));
  assertEquals(order(actor.board).at(-1), "s1");
  const before = order(actor.board);
  const inputs: unknown[] = [
    { blocks: ["s1"], to: "__proto__" },
    { blocks: ["s1"], to: "Front" },
    { blocks: ["s1", "s1"], to: "front" },
    { blocks: Array.from({ length: MAX_ARRANGED + 1 }, (_, at) => `b${at}`), to: "front" },
    { blocks: ["s1"], to: "front", extra: true },
    { blocks: "s1", to: "front" },
    { blocks: [], to: "front" },
    JSON.parse('{"blocks":["s1"],"to":"front","__proto__":{"to":"back"}}'),
  ];
  for (const input of inputs) {
    const refused = await send(agent.run(BOARD, [{ command: "board.block.arrange", input }]));
    assertEquals(refused.type, "refused", JSON.stringify(input).slice(0, 80));
  }
  for (const word of PROTOTYPE_WORDS) {
    const refused = await send(agent.run(BOARD, [arrange([word], "front")]));
    assertEquals(refused.type, "refused", word);
  }
  assertEquals(order(actor.board), before);
});

Deno.test("arrange command: a bad key on an added block is refused with bad_z", async () => {
  const { actor, agent, send } = await setup();
  const keys = ["", "a".repeat(65), "__proto__", "a-b", "а", "<script>"];
  for (const z of keys) {
    const refused = await send(agent.run(BOARD, [{
      command: "board.block.add",
      input: { block: { id: "x1", kind: "note", x: 0, y: 0, w: 100, h: 100, z } },
    }]));
    assert(refused.type === "refused", JSON.stringify(z));
    assertEquals(refused.code, "bad_z", JSON.stringify(z));
    assert(refused.message.includes(".z"), refused.message);
  }
  assertEquals(actor.board.hasBlock("x1"), false);
  // A good key is kept, and a raw `z` edit off the wire is held to the same shape.
  const done = await send(agent.run(BOARD, [{
    command: "board.block.add",
    input: { block: { id: "x1", kind: "note", x: 0, y: 0, w: 100, h: 100, z: "0V" } },
  }]));
  assertEquals(done.type, "done");
  assertEquals(order(actor.board)[1], "x1", "the lowest card");
  const raw = parseClientMessage({
    type: "command",
    id: 1,
    board: BOARD,
    operations: [{ action: "z", item: "block", id: "s1", z: "a".repeat(65) }],
    note: null,
  });
  assertEquals(raw.ok, false);
});

Deno.test("arrange command: two writers moving one block at once leave one order everywhere", async () => {
  const { actor, person, agent, send, clock } = await setup();
  // Both are sent before either is applied: the actor applies them in turn, the last one wins.
  const first = person.run(BOARD, [arrange(["s2"], "front")]);
  const second = agent.run(BOARD, [arrange(["s2"], "back")]);
  await send(first);
  await send(second);
  clock.advance(BATCH_MS);
  await settle();
  const expected = order(actor.board);
  // Whichever came last, s2 is at one end of the cards, and every replica draws the same.
  const cards = expected.slice(1);
  assert(cards[0] === "s2" || cards.at(-1) === "s2", expected.join(" "));
  assertEquals(order(person.replica(BOARD)), expected);
  assertEquals(order(agent.replica(BOARD)), expected);
});

Deno.test("arrange command: 5,000 blocks to the front are one change with short keys", async () => {
  const { actor, person, send } = await setup();
  const ids = Array.from({ length: 5_000 }, (_, at) => `m${at}`);
  for (let start = 0; start < ids.length; start += 500) {
    const calls = ids.slice(start, start + 500).map((id) => add(id, "note", 0, 100));
    assertEquals((await send(person.run(BOARD, calls))).type, "done");
  }
  await send(person.run(BOARD, [add("top", "note", 0, 100)]));
  const before = order(actor.board);
  assertEquals((await send(person.run(BOARD, [arrange(ids, "front")]))).type, "done");
  const drawn = order(actor.board);
  assertEquals(drawn.slice(-5_000), ids, "their order kept, above the rest");
  const longest = Math.max(...ids.map((id) => present(actor.board.block(id)).z.length));
  assert(longest <= 5, `${longest} characters`);
  // One undo takes all 5,000 back.
  await send(person.history(BOARD, "undo"));
  assertEquals(order(actor.board), before);
});
