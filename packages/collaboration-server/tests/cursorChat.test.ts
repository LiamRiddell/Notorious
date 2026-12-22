/**
 * @module
 * Cursor chat through the server (#985, ADR-0238): a person's message goes out with their
 * presence to everyone on the board, a later presence without it takes it away, a selection
 * command keeps it, leaving takes it with the writer, and nothing is written to the board.
 * Hostile: a message the protocol refuses never reaches the board, and the connection stays.
 */
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import type { Writer } from "@notorious/protocol";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with a board of one note, and a person and an agent subscribed, each on its own
 * connection; the raw end of the person's connection is kept to send what no client would.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = Board.create();
  board.addBlock({ id: "n0", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  board.commit();
  server.openBoard(BOARD, board);
  const writers: Writer[] = [{ kind: "person", name: "Sam" }, { kind: "agent", name: "Agent" }];
  const clients: CollaborationClient[] = [];
  const ends: ReturnType<typeof inProcessPair>[1][] = [];
  // Each writer says hello and subscribes on a connection of its own.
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
    ends.push(clientEnd);
  }
  const step = async () => {
    await settle();
    clock.advance(20);
    await settle();
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const chatOf = (name: string) =>
    agent.presenceOf(BOARD).find((entry) => entry.name === name)?.chat;
  return { server, board, person, agent, step, chatOf, personEnd: ends[0] };
}

Deno.test("cursor chat: a message goes out to everyone and stays through a selection", async () => {
  const { server, person, step, chatOf } = await setup();
  person.presence(
    BOARD,
    { x: 1, y: 2 },
    [],
    undefined,
    undefined,
    undefined,
    undefined,
    "On my way",
  );
  await step();
  assertEquals(chatOf("Sam"), "On my way");
  assertEquals(chatOf("Agent"), undefined, "a writer that says nothing shows none");
  const selected = person.select(BOARD, "board.selection.set", { ids: ["n0"] });
  await step();
  assert((await selected).type === "selected");
  assertEquals(chatOf("Sam"), "On my way", "the message stays as the selection changes");
  server.close();
});

Deno.test("cursor chat: presence without it takes it away, and leaving takes it with the writer", async () => {
  const { server, person, agent, step, chatOf } = await setup();
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, "Look here");
  await step();
  assertEquals(chatOf("Sam"), "Look here");
  person.presence(BOARD, null, []);
  await step();
  assertEquals(chatOf("Sam"), undefined);
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, "Again");
  await step();
  person.close();
  await step();
  assertEquals(agent.presenceOf(BOARD).map((entry) => entry.name), ["Agent"]);
  server.close();
});

Deno.test("cursor chat: nothing is written to the board", async () => {
  const { server, board, person, step } = await setup();
  const before = JSON.stringify(board.blocks());
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, "Not stored");
  await step();
  assertEquals(JSON.stringify(board.blocks()), before);
  server.close();
});

Deno.test("cursor chat: hostile: a message the protocol refuses never reaches the board", async () => {
  const { server, person, step, chatOf, personEnd } = await setup();
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, "Fine");
  await step();
  const refused = ["", "a".repeat(81), "a​b", "‮evil", "two  spaces", 7, { x: 1 }, null];
  for (const chat of refused) {
    personEnd?.send({ type: "presence", board: BOARD, cursor: null, selection: [], chat });
    await step();
    assertEquals(chatOf("Sam"), "Fine", `the refused ${JSON.stringify(chat)} left out`);
  }
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, "Still here");
  await step();
  assertEquals(chatOf("Sam"), "Still here");
  server.close();
});
