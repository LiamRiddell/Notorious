import { assert, assertEquals } from "@std/assert";
import { present, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { Board } from "@notorious/model";
import {
  COLLABORATION_PROTOCOL_VERSION,
  isWellFormedRefusal,
  readServerMessage,
  type RefusedMessage,
  type ServerMessage,
  type Writer,
} from "@notorious/protocol";
import {
  BATCH_MS,
  CLOSE,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  portTransport,
  RATE_BURST,
  TICK_MS,
  type Transport,
} from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";

async function setup(
  writers: Writer[] = [{ kind: "person", name: "Sam" }, { kind: "agent", name: "Agent 1" }],
) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const writer of writers) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello(writer);
    await settle();
    await hello;
    const sub = client.subscribe(BOARD);
    await settle();
    await sub;
    clients.push(client);
  }
  const step = async (ms = BATCH_MS) => {
    await settle();
    clock.advance(ms);
    await settle();
  };
  return { clock, server, actor, clients, step };
}

/**
 * A raw connection, to send what a well-behaved client never would.
 */
function raw(server: CollaborationServer) {
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const received: ServerMessage[] = [];
  clientEnd.onMessage((message) => received.push(serverMessage(message)));
  return {
    send: (message: unknown) => clientEnd.send(message),
    received,
    close: () => clientEnd.close(),
  };
}

const add = (id: string, extra: Record<string, unknown> = {}) => ({
  action: "add" as const,
  block: { id, kind: "note" as const, x: 0, y: 0, w: 10, h: 10, ...extra },
});

Deno.test("server: a session must say hello first, once, in this protocol", async () => {
  const server = new CollaborationServer({ clock: new SimulatedClock(), scheduleWork: AT_ONCE });
  server.openBoard(BOARD, Board.create());
  const connection = raw(server);
  // Before hello, a hello in the wrong protocol, the first good hello, then a second hello.
  connection.send({ type: "subscribe", id: 1, board: BOARD });
  connection.send({ type: "hello", id: 2, protocol: 99, writer: { kind: "agent", name: "A" } });
  connection.send({
    type: "hello",
    id: 3,
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind: "agent", name: "A" },
  });
  connection.send({
    type: "hello",
    id: 4,
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind: "agent", name: "B" },
  });
  await settle();
  assertEquals(
    connection.received.map((message) => message.type === "refused" ? message.code : message.type),
    ["not_ready", "version", "welcome", "not_ready"],
  );
  const welcome = connection.received[2];
  assert(welcome?.type === "welcome" && welcome.peer.session === "s1" && welcome.peer.name === "A");
  server.close();
});

Deno.test("server: garbage is refused by name and the session carries on", async () => {
  const server = new CollaborationServer({ clock: new SimulatedClock(), scheduleWork: AT_ONCE });
  server.openBoard(BOARD, Board.create());
  const connection = raw(server);
  for (const value of [...VALUE_EDGES, ...TEXT_EDGES.slice(0, 10)]) connection.send(value);
  connection.send({
    type: "hello",
    id: 7,
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind: "agent", name: "A" },
  });
  await settle();
  const last = connection.received.at(-1);
  assertEquals(last?.type, "welcome");
  for (const message of connection.received.slice(0, -1)) {
    assert(message.type === "refused" && isWellFormedRefusal(message, 0), JSON.stringify(message));
  }
  server.close();
});

Deno.test("server: boards must be open and subscribed before acting on them", async () => {
  const { server, clients } = await setup([{ kind: "agent", name: "A" }]);
  const client = present(clients[0]);
  const results = [
    client.command(OTHER, [add("x")]),
    client.lock(OTHER, ["x"]),
  ];
  await settle();
  assertEquals(
    (await Promise.all(results)).map((reply) => reply.type === "refused" ? reply.code : reply.type),
    ["no_board", "no_board"],
  );
  const again = client.subscribe(BOARD).catch((error: Error) => error.message);
  await settle();
  assert(String(await again).includes("already subscribed"));
  const unsub = client.unsubscribe(BOARD);
  await settle();
  assertEquals((await unsub).type, "done");
  const after = client.command(BOARD, [add("x")]);
  await settle();
  const reply = await after;
  assertEquals(reply.type === "refused" ? reply.code : reply.type, "not_subscribed");
  server.close();
});

Deno.test("server: a change reaches every subscriber in one batch per frame", async () => {
  const { server, clients, step, actor } = await setup();
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const changes: ServerMessage[] = [];
  agent.listen((message) => {
    if (message.type === "changes") changes.push(message);
  });
  const r1 = person.command(BOARD, [add("x")], "first");
  const r2 = agent.command(BOARD, [add("y")]);
  await settle();
  assertEquals([(await r1).type, (await r2).type], ["done", "done"]);
  await step();
  assertEquals(changes.length, 1, "both commands in one batch");
  const batch = changes[0];
  assert(batch?.type === "changes");
  assertEquals(batch.commits.map((commit) => commit.seq), [1, 2]);
  assertEquals(actor.seq, 2);
  assertEquals([...present(person.replica(BOARD)).blocks().keys()].sort(), ["x", "y"]);
  assertEquals([...present(agent.replica(BOARD)).blocks().keys()].sort(), ["x", "y"]);
  server.close();
});

Deno.test("server: the first change after a quiet spell goes out at once", async () => {
  const { server, clients, clock, actor } = await setup();
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  let seen = -1;
  agent.listen((message) => {
    if (message.type === "changes") seen = clock.now();
  });
  clock.advance(1_000);
  const sent = clock.now();
  person.command(BOARD, [add("x")]);
  await settle();
  clock.advance(0);
  await settle();
  assertEquals(seen, sent, "no wait for the frame");
  assertEquals(actor.seq, 1);
  server.close();
});

Deno.test("server: editing takes an editing lock that ends after a pause", async () => {
  const { server, clients, step, actor } = await setup();
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const created = person.command(BOARD, [add("x")]);
  await step();
  await created;
  assertEquals(actor.locks().map((lock) => [lock.block, lock.kind, lock.holder.name]), [[
    "x",
    "editing",
    "Sam",
  ]]);
  const blocked = agent.command(BOARD, [{ action: "move", id: "x", x: 1, y: 1 }]);
  await settle();
  const reply = await blocked;
  assert(
    reply.type === "refused" && reply.code === "locked" && reply.locks[0]?.holder.name === "Sam",
  );
  await step(EDITING_IDLE_MS + TICK_MS);
  assertEquals(actor.locks(), []);
  const later = agent.command(BOARD, [{ action: "move", id: "x", x: 1, y: 1 }]);
  await settle();
  assertEquals((await later).type, "done");
  server.close();
});

Deno.test("server: closing a connection releases its locks and presence", async () => {
  const { server, clients, step, actor } = await setup();
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const made = person.command(BOARD, [add("x"), add("y")]);
  await step();
  await made;
  await step(EDITING_IDLE_MS + TICK_MS);
  const locked = agent.lock(BOARD, ["x", "y"]);
  agent.presence(BOARD, { x: 4, y: 5 }, ["x"]);
  await step();
  await locked;
  assertEquals(actor.locks().length, 2);
  assertEquals(
    person.presenceOf(BOARD).find((entry) => entry.name === "Agent 1")?.cursor,
    { x: 4, y: 5 },
  );
  assertEquals(person.locks(BOARD).length, 2, "the person sees the agent's locks");
  agent.close();
  await step();
  assertEquals(actor.locks(), []);
  assertEquals(person.presenceOf(BOARD).map((entry) => entry.name), ["Sam"]);
  assertEquals(server.sessions, 1);
  server.close();
});

Deno.test("server: reads answer from committed state, by name or whole", async () => {
  const { server, clients, step } = await setup();
  const person = present(clients[0], "person");
  const made = person.command(BOARD, [add("x", { text: "hi" }), add("y")]);
  await step();
  await made;
  const some = person.read(BOARD, ["x", "zz"]);
  const all = person.read(BOARD, null);
  await settle();
  const [named, whole] = [await some, await all];
  assert(named.type === "blocks" && whole.type === "blocks");
  assertEquals(named.blocks.map((block) => [block.id, block.text]), [["x", "hi"]]);
  assertEquals(whole.blocks.length, 2);
  assertEquals(named.seq, 1);
  server.close();
});

Deno.test("server: a writer over its budget is told how long to wait, and others are not slowed", async () => {
  const { server, clients, clock } = await setup();
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const replies = Array.from(
    { length: RATE_BURST + 5 },
    (_, i) => agent.command(BOARD, [add(`b${i}`)]),
  );
  await settle(60);
  const done = await Promise.all(replies);
  const limited = done.filter((reply): reply is RefusedMessage =>
    reply.type === "refused" && reply.code === "rate_limited"
  );
  assertEquals(limited.length, 5);
  assert(
    limited.every((reply) =>
      reply.retryAfter !== null && reply.retryAfter > 0 && isWellFormedRefusal(reply, clock.now())
    ),
  );
  const other = person.command(BOARD, [add("p")]);
  await settle();
  assertEquals((await other).type, "done", "the person has a budget of their own");
  server.close();
});

Deno.test("server: an agent's held lock lives while it works and ends five minutes after it stops", async () => {
  const { server, clients, step, actor } = await setup();
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const made = person.command(BOARD, [add("x")]);
  await step();
  await made;
  await step(EDITING_IDLE_MS + TICK_MS);
  const locked = agent.lock(BOARD, ["x"]);
  await step();
  await locked;
  // Two minutes of work: the lease keeps being renewed.
  for (let i = 0; i < 8; i++) {
    agent.renew();
    await step(15_000);
  }
  assertEquals(actor.locks().length, 1);
  // Then silence: it is gone by five and a half minutes.
  await step(5.5 * 60_000 + TICK_MS);
  assertEquals(actor.locks(), []);
  server.close();
});

Deno.test("server: a person breaks an agent's lock; an agent cannot", async () => {
  // An agent holds a lock; another agent's break is refused, then the person's goes through.
  const { server, clients, step, actor } = await setup([
    { kind: "person", name: "Sam" },
    { kind: "agent", name: "Agent 1" },
    { kind: "agent", name: "Agent 2" },
  ]);
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const otherAgent = present(clients[2], "other agent");
  const made = person.command(BOARD, [add("x")]);
  await step();
  await made;
  await step(EDITING_IDLE_MS + TICK_MS);
  const lock = agent.lock(BOARD, ["x"]);
  await step();
  await lock;
  const byAgent = otherAgent.breakLocks(BOARD, ["x"]);
  const byPerson = person.breakLocks(BOARD, ["x"]);
  await step();
  const [r1, r2] = [await byAgent, await byPerson];
  assertEquals(r1.type === "refused" ? r1.code : r1.type, "not_allowed");
  assertEquals(r2.type, "done");
  assertEquals(actor.locks(), []);
  server.close();
});

Deno.test("server: locking a block that does not exist is refused, and nothing is locked", async () => {
  const { server, clients, actor } = await setup();
  const result = present(clients[0]).lock(BOARD, ["ghost"]);
  await settle();
  const reply = await result;
  assertEquals(reply.type === "refused" ? reply.code : reply.type, "missing");
  assertEquals(actor.locks(), []);
  server.close();
});

Deno.test("server: closing the server closes every connection and flushes", async () => {
  const { server, clients, actor } = await setup();
  const made = present(clients[0]).command(BOARD, [add("x")]);
  await settle();
  await made;
  server.close();
  await settle();
  assertEquals(server.sessions, 0);
  assertEquals(
    present(clients[1]).replica(BOARD)?.blocks().has("x"),
    true,
    "the last change went out before closing",
  );
  assertEquals(actor.size, 0);
});

Deno.test("transport: in-process messages arrive in order, and a close reaches both ends", async () => {
  const [sender, receiver] = inProcessPair();
  const got: unknown[] = [];
  let closed = 0;
  receiver.onMessage((message) => got.push(message));
  sender.onClose(() => closed++);
  receiver.onClose(() => closed++);
  for (let i = 0; i < 5; i++) sender.send(i);
  await settle();
  assertEquals(got, [0, 1, 2, 3, 4]);
  sender.close();
  sender.close();
  sender.send(9);
  await settle();
  assertEquals(closed, 2);
  assertEquals(got.length, 5, "nothing after close");
});

Deno.test("transport: a port transport clones messages and passes on a close", async () => {
  const channel = new MessageChannel();
  const sender: Transport = portTransport(channel.port1);
  const receiver: Transport = portTransport(channel.port2);
  const got: unknown[] = [];
  const closed = Promise.withResolvers<void>();
  receiver.onMessage((message) => got.push(message));
  receiver.onClose(() => closed.resolve());
  sender.onMessage(() => {});
  const sent = { bytes: new Uint8Array([1, 2, 3]) };
  sender.send(sent);
  await new Promise((done) => setTimeout(done, 20));
  assertEquals(got, [{ bytes: new Uint8Array([1, 2, 3]) }]);
  assert(got[0] !== sent, "cloned across the port");
  sender.close();
  await closed.promise;
  assertEquals(CLOSE, "notorious.collaboration.close");
  sender.send("after");
});

/**
 * `value` read as a server message; a message the server got wrong fails the test by the field
 * at fault.
 */
function serverMessage(value: unknown): ServerMessage {
  const read = readServerMessage(value);
  if (!read.ok) throw new Error(`${read.problem.path}: ${read.problem.message}`);
  return read.value;
}
