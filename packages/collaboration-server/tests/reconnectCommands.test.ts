/**
 * @module
 * Removing a block without breaking the flow through it, through the board actor (#502): one
 * change that removes the block and joins what fed it to what it fed, reaching the other client
 * alike, and one undo putting the block and its connectors back with the new one gone; a block
 * locked in place or held by someone else refusing the whole change, so no connector is added;
 * and too many joins refused before anything changes.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board, type Connector } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000RCN";

/**
 * A server with one board, a person and an agent subscribed, and a flow a to x to y.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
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
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    ...["a", "x", "y"].map((id, at) => add(id, at * 400)),
    connect("c1", "a", "x"),
    connect("c2", "x", "y"),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a sticky at x.
 */
function add(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200 } },
  };
}

/**
 * A call that connects two blocks.
 */
function connect(id: string, from: string, to: string): CommandCall {
  return { command: "board.connector.add", input: { id, from, to, label: "next" } };
}

/**
 * The call that removes x and joins around it.
 */
const REMOVE: CommandCall = {
  command: "board.block.remove",
  input: { id: "x", reconnect: true },
};

/**
 * A board's connectors as "from>to label", sorted.
 */
function flows(connectors: Iterable<Connector> | undefined): string[] {
  return [...(connectors ?? [])]
    .map((connector) => `${String(connector.from)}>${String(connector.to)} ${connector.label}`)
    .sort();
}

Deno.test("reconnect: one change removes x and joins a to y, alike everywhere; one undo", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(agent.run(BOARD, [REMOVE]));
  assert(done.type === "done");
  assertEquals(actor.board.block("x"), undefined);
  assertEquals(flows(actor.board.connectors().values()), ["a>y next"]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(flows(person.replica(BOARD)?.connectors().values()), ["a>y next"]);
  assertEquals(flows(agent.replica(BOARD)?.connectors().values()), ["a>y next"]);
  // One undo puts x and both its connectors back and takes the new one away.
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.history(BOARD, "undo"));
  assert(actor.board.block("x") !== undefined);
  assertEquals(flows(actor.board.connectors().values()), ["a>x next", "x>y next"]);
});

Deno.test("reconnect: a held or locked block refuses the whole change, adding nothing", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.lock(BOARD, ["x"]));
  const held = await send(agent.run(BOARD, [REMOVE]));
  assert(held.type === "refused");
  assert(held.message.includes("Sam"), held.message);
  assertEquals(flows(actor.board.connectors().values()), ["a>x next", "x>y next"]);
  await send(person.unlock(BOARD, ["x"]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["x"] } }]));
  const locked = await send(agent.run(BOARD, [REMOVE]));
  assert(locked.type === "refused");
  assertEquals(flows(actor.board.connectors().values()), ["a>x next", "x>y next"]);
});

Deno.test("reconnect: too many joins are refused before anything changes", async () => {
  const { actor, agent, send, clock } = await setup();
  // 41 more feeders and 24 more fed: 42 by 25 is 1,050 joins, past the 1,000 cap.
  const more: CommandCall[] = [];
  for (let at = 0; at < 41; at++) {
    more.push(add(`f${at}`, -1000), connect(`fi${at}`, `f${at}`, "x"));
  }
  for (let at = 0; at < 24; at++) more.push(add(`t${at}`, 3000), connect(`to${at}`, "x", `t${at}`));
  await send(agent.run(BOARD, more));
  clock.advance(EDITING_IDLE_MS + 1);
  const before = actor.board.connectors().size;
  const refused = await send(agent.run(BOARD, [REMOVE]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "invalid");
  assert(actor.board.block("x") !== undefined);
  assertEquals(actor.board.connectors().size, before);
});
