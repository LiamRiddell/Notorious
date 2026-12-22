/**
 * @module
 * The `select` request (#50, ADR-0101): a writer runs a selection command on its own selection,
 * planned against the committed board and its presence; the new selection goes out as its
 * presence and never touches another writer's. Ids not on the board are reported; a command that
 * is not a selection command, an input the schema refuses and a selection larger than presence
 * carries are refused by name, leaving the selection as it was.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { MAX_LOCK_BLOCKS, type Writer } from "@notorious/protocol";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with a board of `blocks` notes, n0 upwards, and a person and an agent subscribed.
 */
async function setup(blocks = 3) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  // The board, its notes committed before anyone subscribes.
  const board = Board.create();
  for (let at = 0; at < blocks; at++) {
    board.addBlock({ id: `n${at}`, kind: "note", x: at * 20, y: 0, w: 10, h: 10 });
  }
  board.commit();
  server.openBoard(BOARD, board);
  // A person and an agent, each on its own connection, each subscribed.
  const writers: Writer[] = [{ kind: "person", name: "Sam" }, { kind: "agent", name: "Agent" }];
  const clients: CollaborationClient[] = [];
  for (const writer of writers) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello(writer);
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  const step = async () => {
    await settle();
    clock.advance(20);
    await settle();
  };
  // What the person sees of each writer's selection is how the selection commands are checked.
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const selectionOf = (name: string) =>
    person.presenceOf(BOARD).find((entry) => entry.name === name)?.selection;
  return { server, person, agent, step, selectionOf };
}

Deno.test("select: an agent's selection goes out as its presence, never the person's", async () => {
  const { server, person, agent, step, selectionOf } = await setup();
  person.presence(BOARD, null, ["n2"]);
  const set = agent.select(BOARD, "board.selection.set", { ids: ["n0", "gone", "n1", "n0"] });
  await step();
  assertEquals(await set, {
    type: "selected",
    id: 3,
    board: BOARD,
    selection: ["n0", "n1"],
    dropped: ["gone"],
    note: null,
  });
  assertEquals(selectionOf("Agent"), ["n0", "n1"]);
  assertEquals(selectionOf("Sam"), ["n2"]);
  // Add and remove start from the agent's own selection.
  const added = agent.select(BOARD, "board.selection.add", { ids: ["n2"] });
  await step();
  assert((await added).type === "selected");
  assertEquals(selectionOf("Agent"), ["n0", "n1", "n2"]);
  const removed = agent.select(BOARD, "board.selection.remove", { ids: ["n1"] });
  await step();
  assert((await removed).type === "selected");
  assertEquals(selectionOf("Agent"), ["n0", "n2"]);
  const cleared = agent.select(BOARD, "board.selection.clear", {});
  await step();
  assert((await cleared).type === "selected");
  assertEquals(selectionOf("Agent"), []);
  assertEquals(selectionOf("Sam"), ["n2"]);
  server.close();
});

Deno.test("select: hostile commands and inputs are refused by name, the selection kept", async () => {
  const { server, agent, step, selectionOf } = await setup();
  const first = agent.select(BOARD, "board.selection.set", { ids: ["n0"] });
  await step();
  await first;
  const cases: [string, unknown, string][] = [
    ["board.block.move", { id: "n0", x: 1, y: 1 }, "invalid"],
    ["board.selection.nothing", {}, "missing"],
    ["board.selection.set", { ids: "n0" }, "invalid"],
    ["board.selection.set", {}, "invalid"],
    ["board.selection.all", { scope: "n1" }, "invalid"],
    ["board.selection.all", { scope: "__proto__" }, "missing"],
    [
      "board.selection.set",
      { ids: Array.from({ length: 10_001 }, (_, at) => `b${at}`) },
      "invalid",
    ],
  ];
  for (const [command, input, code] of cases) {
    const reply = agent.select(BOARD, command, input);
    await step();
    const answer = await reply;
    assert(answer.type === "refused", command);
    assertEquals(answer.code, code, `${command} ${JSON.stringify(input).slice(0, 40)}`);
  }
  // Prototype names find nothing and are reported, never refused.
  const words = agent.select(BOARD, "board.selection.add", { ids: [...PROTOTYPE_WORDS] });
  await step();
  const answer = await words;
  assert(answer.type === "selected");
  assertEquals(answer.dropped, [...PROTOTYPE_WORDS]);
  assertEquals(selectionOf("Agent"), ["n0"]);
  assertEquals(Reflect.get({}, "constructor"), Object);
  server.close();
});

Deno.test("select: Select all larger than presence carries is refused too_large", async () => {
  const { server, agent, step, selectionOf } = await setup(MAX_LOCK_BLOCKS + 1);
  const all = agent.select(BOARD, "board.selection.all", {});
  await step();
  const answer = await all;
  assert(answer.type === "refused");
  assertEquals(answer.code, "too_large");
  assertEquals(selectionOf("Agent"), []);
  server.close();
});

Deno.test("select: a writer not subscribed is refused", async () => {
  const { server, step } = await setup(1);
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const stranger = new CollaborationClient(clientEnd);
  const hello = stranger.hello({ kind: "agent", name: "Stranger" });
  await settle();
  await hello;
  const reply = stranger.select(BOARD, "board.selection.all", {});
  await step();
  const answer = await reply;
  assert(answer.type === "refused");
  assertEquals(answer.code, "not_subscribed");
  server.close();
});
