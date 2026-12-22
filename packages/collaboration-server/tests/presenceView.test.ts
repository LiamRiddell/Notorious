/**
 * @module
 * A writer's view in presence (#152, ADR-0150): the part of the board on a person's screen goes
 * out with their presence to everyone on the board, a writer that sends none shows none, a later
 * presence without one takes it away, a selection command keeps it, and leaving takes it with the
 * writer. Hostile: a view the protocol refuses never reaches the board, and the connection stays.
 */
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import type { Writer } from "@notorious/protocol";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const VIEW = { x: -100, y: 40, w: 1_280, h: 800 };

/**
 * A server with a board of two notes, and a person and an agent subscribed, each on its own
 * connection; the raw end of the person's connection is kept to send what no client would.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = Board.create();
  board.addBlock({ id: "n0", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  board.addBlock({ id: "n1", kind: "note", x: 20, y: 0, w: 10, h: 10 });
  board.commit();
  server.openBoard(BOARD, board);
  const writers: Writer[] = [{ kind: "person", name: "Sam" }, { kind: "agent", name: "Agent" }];
  const clients: CollaborationClient[] = [];
  const ends: ReturnType<typeof inProcessPair>[1][] = [];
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
  // What the agent sees of a writer's view is how the person's view is checked.
  const viewOf = (name: string) =>
    agent.presenceOf(BOARD).find((entry) => entry.name === name)?.view;
  return { server, person, agent, step, viewOf, personEnd: ends[0] };
}

Deno.test("presence view: a person's view goes out to everyone, an agent's absent", async () => {
  const { server, person, agent, step, viewOf } = await setup();
  person.presence(BOARD, { x: 1, y: 2 }, ["n0"], VIEW);
  agent.presence(BOARD, null, ["n1"]);
  await step();
  assertEquals(viewOf("Sam"), VIEW);
  assertEquals(viewOf("Agent"), undefined, "a writer that sends no view shows none");
  assertEquals(
    person.presenceOf(BOARD).find((entry) => entry.name === "Sam")?.view,
    VIEW,
    "the writer's own echo carries it too",
  );
  // A later presence without a view takes it away.
  person.presence(BOARD, { x: 1, y: 2 }, ["n0"]);
  await step();
  assertEquals(viewOf("Sam"), undefined);
  server.close();
});

Deno.test("presence view: a selection command keeps the view, and leaving takes it", async () => {
  const { server, person, step, viewOf, agent } = await setup();
  person.presence(BOARD, null, [], VIEW);
  await step();
  const selected = person.select(BOARD, "board.selection.set", { ids: ["n1"] });
  await step();
  assert((await selected).type === "selected");
  assertEquals(viewOf("Sam"), VIEW, "the view stays as the selection changes");
  person.close();
  await step();
  assertEquals(agent.presenceOf(BOARD).map((entry) => entry.name), ["Agent"]);
  server.close();
});

Deno.test("presence view: hostile: a view the protocol refuses never reaches the board", async () => {
  const { server, person, step, viewOf, personEnd } = await setup();
  person.presence(BOARD, null, [], VIEW);
  await step();
  for (const view of [{ ...VIEW, w: 0 }, { ...VIEW, h: -5 }, { ...VIEW, extra: 1 }, "wide"]) {
    personEnd?.send({ type: "presence", board: BOARD, cursor: null, selection: [], view });
    await step();
    assertEquals(viewOf("Sam"), VIEW, `the refused ${JSON.stringify(view)} left out`);
  }
  // The connection still works after the refusals.
  person.presence(BOARD, null, [], { ...VIEW, x: 0 });
  await step();
  assertEquals(viewOf("Sam")?.x, 0);
  server.close();
});

Deno.test("presence summon: a person's count goes out to everyone and stays through a selection", async () => {
  const { server, person, agent, step } = await setup();
  const summonOf = (name: string) =>
    agent.presenceOf(BOARD).find((entry) => entry.name === name)?.summon;
  person.presence(BOARD, null, [], VIEW, 2);
  await step();
  assertEquals(summonOf("Sam"), 2);
  assertEquals(summonOf("Agent"), undefined, "a writer that never summoned shows no count");
  const selected = person.select(BOARD, "board.selection.set", { ids: ["n1"] });
  await step();
  assert((await selected).type === "selected");
  assertEquals(summonOf("Sam"), 2, "the count stays as the selection changes");
  server.close();
});

Deno.test("presence bring: who a person brings goes out to everyone and stays through a selection (#184)", async () => {
  const { server, person, agent, step } = await setup();
  const bringOf = (name: string) =>
    agent.presenceOf(BOARD).find((entry) => entry.name === name)?.bring;
  const bring = { everyone: false, sessions: ["s1", "s9"] };
  person.presence(BOARD, null, [], VIEW, undefined, bring);
  await step();
  assertEquals(bringOf("Sam"), bring);
  assertEquals(bringOf("Agent"), undefined, "a writer bringing no one shows none");
  const selected = person.select(BOARD, "board.selection.set", { ids: ["n1"] });
  await step();
  assert((await selected).type === "selected");
  assertEquals(bringOf("Sam"), bring, "the bring stays as the selection changes");
  // Presence without it releases everyone.
  person.presence(BOARD, null, [], VIEW);
  await step();
  assertEquals(bringOf("Sam"), undefined);
  server.close();
});

Deno.test("presence bring: hostile: a bring the protocol refuses never reaches the board (#184)", async () => {
  const { server, person, agent, step, personEnd } = await setup();
  const bringOf = () => agent.presenceOf(BOARD).find((entry) => entry.name === "Sam")?.bring;
  const good = { everyone: true, sessions: [] };
  person.presence(BOARD, null, [], VIEW, undefined, good);
  await step();
  const sessions = Array.from({ length: 101 }, (_, index) => `s${index + 1}`);
  for (const bring of [{ everyone: false, sessions }, { everyone: 1, sessions: [] }, "all", 7]) {
    personEnd?.send({ type: "presence", board: BOARD, cursor: null, selection: [], bring });
    await step();
    assertEquals(bringOf(), good, "the refused bring left out");
  }
  server.close();
});

Deno.test("presence timer: a person's timer goes out to everyone as sent, and leaves with them (#993)", async () => {
  const { server, person, agent, step } = await setup();
  const timerOf = (name: string) =>
    agent.presenceOf(BOARD).find((entry) => entry.name === name)?.timer;
  const timer = { left: 240_000, length: 300_000, paused: false };
  person.presence(
    BOARD,
    null,
    [],
    VIEW,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    timer,
  );
  await step();
  assertEquals(timerOf("Sam"), timer, "carried as sent: the server keeps no clock of it");
  assertEquals(timerOf("Agent"), undefined, "a writer running no timer shows none");
  const selected = person.select(BOARD, "board.selection.set", { ids: ["n1"] });
  await step();
  assert((await selected).type === "selected");
  assertEquals(timerOf("Sam"), timer, "the timer stays as the selection changes");
  // Paused, then stopped: presence without it takes it away.
  person.presence(BOARD, null, [], VIEW, undefined, undefined, undefined, undefined, undefined, {
    ...timer,
    paused: true,
  });
  await step();
  assertEquals(timerOf("Sam")?.paused, true);
  person.presence(BOARD, null, [], VIEW);
  await step();
  assertEquals(timerOf("Sam"), undefined);
  // A timer leaves the board with its writer.
  person.presence(
    BOARD,
    null,
    [],
    VIEW,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    timer,
  );
  await step();
  person.close();
  await step();
  assertEquals(agent.presenceOf(BOARD).map((entry) => entry.name), ["Agent"]);
  server.close();
});

Deno.test("presence timer: hostile: a timer the protocol refuses never reaches the board (#993)", async () => {
  const { server, person, agent, step, personEnd } = await setup();
  const timerOf = () => agent.presenceOf(BOARD).find((entry) => entry.name === "Sam")?.timer;
  const good = { left: 60_000, length: 60_000, paused: false };
  person.presence(
    BOARD,
    null,
    [],
    VIEW,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    good,
  );
  await step();
  // Each refused presence is sent raw, as no client would, and the good timer must stay.
  const refused = [
    { left: 60_001, length: 60_000, paused: false },
    { left: 0, length: 21_600_001, paused: false },
    { left: -1, length: 60_000, paused: false },
    { left: 0.5, length: 60_000, paused: false },
    { left: 0, length: 60_000, paused: "yes" },
    JSON.parse('{"left":0,"length":60000,"paused":false,"__proto__":{"paused":true}}'),
    "5:00",
    7,
  ];
  for (const timer of refused) {
    personEnd?.send({ type: "presence", board: BOARD, cursor: null, selection: [], timer });
    await step();
    assertEquals(timerOf(), good, `the refused ${JSON.stringify(timer)} left out`);
  }
  person.presence(BOARD, null, [], VIEW, undefined, undefined, undefined, undefined, undefined, {
    ...good,
    paused: true,
  });
  await step();
  assertEquals(timerOf()?.paused, true, "the connection still works");
  server.close();
});

Deno.test("presence summon: hostile: a count the protocol refuses never reaches the board", async () => {
  const { server, person, agent, step, personEnd } = await setup();
  const summonOf = () => agent.presenceOf(BOARD).find((entry) => entry.name === "Sam")?.summon;
  person.presence(BOARD, null, [], VIEW, 1);
  await step();
  for (const summon of [-1, 0.5, 1_000_001, "2", "constructor", Number.NaN]) {
    personEnd?.send({ type: "presence", board: BOARD, cursor: null, selection: [], summon });
    await step();
    assertEquals(summonOf(), 1, `the refused ${String(summon)} left out`);
  }
  person.presence(BOARD, null, [], VIEW, 2);
  await step();
  assertEquals(summonOf(), 2, "the connection still works");
  server.close();
});
