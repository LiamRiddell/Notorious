/**
 * The board server's lanes (#259): messages wait in their writer's lane, so a person's edit
 * goes ahead of agents' edits already waiting, while each connection keeps its own order.
 */
import { assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { COLLABORATION_PROTOCOL_VERSION, readServerMessage } from "@notorious/protocol";
import {
  CollaborationServer,
  DRAIN_BATCH,
  inProcessPair,
  MAX_QUEUED_PER_CONNECTION,
  nextTurn,
  QUEUE_FULL_RETRY_MS,
} from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A raw connection that records the ids of the replies it gets.
 */
function connection(server: CollaborationServer, log: string[] = [], label = "") {
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const replies: number[] = [];
  clientEnd.onMessage((message) => {
    const read = readServerMessage(message);
    const reply = read.ok ? read.value : null;
    if ((reply?.type === "done" || reply?.type === "refused") && reply.id !== null) {
      replies.push(reply.id);
      log.push(`${label}${reply.id}`);
    }
  });
  return { send: (message: unknown) => clientEnd.send(message), replies };
}

/**
 * A command adding one note, with a request id.
 */
const add = (id: number) => ({
  type: "command",
  id,
  board: BOARD,
  operations: [{ action: "add", block: { id: `n${id}`, kind: "note", x: 0, y: 0, w: 10, h: 10 } }],
  note: null,
});

Deno.test("lanes: a person's edit goes ahead of agents' edits already waiting", async () => {
  const runs: (() => void)[] = [];
  const server = new CollaborationServer({
    clock: new SimulatedClock(),
    scheduleWork: (run) => runs.push(run),
  });
  server.openBoard(BOARD, Board.create());
  const order: string[] = [];
  const person = connection(server, order, "person ");
  const agent = connection(server, order, "agent ");
  const hello = (kind: string) => ({
    type: "hello",
    id: 1,
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind, name: kind === "person" ? "Sam" : "Agent" },
  });
  // Say hello and subscribe, letting the server handle each step.
  for (const [end, kind] of [[person, "person"], [agent, "agent"]] as const) {
    end.send(hello(kind));
    await settle();
    end.send({ type: "subscribe", id: 2, board: BOARD });
    await settle();
  }
  while (runs.length > 0) runs.shift()?.();
  await settle();
  // Agents' edits arrive first; the person's arrives while they wait.
  for (let id = 10; id < 15; id++) agent.send(add(id));
  person.send(add(100));
  await settle();
  while (runs.length > 0) runs.shift()?.();
  await settle();
  // The person's edit was handled first; the agent's kept their own order.
  const edits = order.filter((entry) => !/ [12]$/.test(entry));
  assertEquals(edits, ["person 100", "agent 10", "agent 11", "agent 12", "agent 13", "agent 14"]);
  server.close();
});

Deno.test("lanes: at most a batch of messages is handled before new ones are let in", async () => {
  const runs: (() => void)[] = [];
  const server = new CollaborationServer({
    clock: new SimulatedClock(),
    scheduleWork: (run) => runs.push(run),
  });
  server.openBoard(BOARD, Board.create());
  const agent = connection(server);
  agent.send({
    type: "hello",
    id: 1,
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind: "agent", name: "Agent" },
  });
  // With hello, exactly two batches of messages wait.
  for (let id = 2; id < 1 + DRAIN_BATCH * 2; id++) agent.send({ type: "renew", id });
  await settle();
  assertEquals(runs.length, 1);
  runs.shift()?.();
  // The first drain stops after a batch and comes back for the rest.
  assertEquals(runs.length, 1);
  runs.shift()?.();
  assertEquals(runs.length, 0);
  server.close();
});

Deno.test("lanes: handled at once when asked, as the simulated tests do", async () => {
  const server = new CollaborationServer({ clock: new SimulatedClock(), scheduleWork: AT_ONCE });
  server.openBoard(BOARD, Board.create());
  const person = connection(server);
  person.send({
    type: "hello",
    id: 1,
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind: "person", name: "Sam" },
  });
  await settle();
  person.send({ type: "subscribe", id: 2, board: BOARD });
  await settle();
  person.send(add(3));
  await settle();
  assertEquals(person.replies.includes(3), true);
  server.close();
});

Deno.test("lanes: the next turn comes after the current task, without a timer", async () => {
  const seen: string[] = [];
  const done = new Promise<void>((resolve) =>
    nextTurn(() => {
      seen.push("next turn");
      resolve();
    })
  );
  seen.push("now");
  await done;
  assertEquals(seen, ["now", "next turn"]);
});

/**
 * A raw connection that records every refusal it is sent, with its code and wait.
 */
function refusals(server: CollaborationServer) {
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const refused: { id: number | null; code: string; retryAfter: number | null }[] = [];
  const answered: number[] = [];
  clientEnd.onMessage((message) => {
    const read = readServerMessage(message);
    if (!read.ok) return;
    const reply = read.value;
    if (reply.type === "refused") {
      refused.push({ id: reply.id, code: reply.code, retryAfter: reply.retryAfter });
    } else if ("id" in reply && typeof reply.id === "number") answered.push(reply.id);
  });
  return { send: (message: unknown) => clientEnd.send(message), refused, answered };
}

Deno.test("lanes: hostile: a connection flooding the server is refused past its limit, and others are not", async () => {
  const runs: (() => void)[] = [];
  const server = new CollaborationServer({
    clock: new SimulatedClock(),
    scheduleWork: (run) => runs.push(run),
  });
  const flood = refusals(server);
  const quiet = refusals(server);
  // Nothing is handled while the flood arrives: past the limit each message is refused at once.
  const sent = MAX_QUEUED_PER_CONNECTION + 50;
  for (let id = 1; id <= sent; id++) flood.send({ type: "renew", id });
  quiet.send({ type: "renew", id: 1 });
  await settle();
  const limited = flood.refused.filter((refusal) => refusal.code === "rate_limited");
  assertEquals(limited.length, 50);
  assertEquals(limited[0], {
    id: MAX_QUEUED_PER_CONNECTION + 1,
    code: "rate_limited",
    retryAfter: QUEUE_FULL_RETRY_MS,
  });
  // Once the server catches up, the flood's next message is taken again.
  while (runs.length > 0) runs.shift()?.();
  await settle();
  assertEquals(quiet.refused.filter((refusal) => refusal.code === "rate_limited"), []);
  flood.send({ type: "renew", id: sent + 1 });
  await settle();
  while (runs.length > 0) runs.shift()?.();
  await settle();
  assertEquals(flood.refused.filter((refusal) => refusal.code === "rate_limited").length, 50);
  assertEquals(flood.refused.at(-1)?.id, sent + 1, "handled, refused only for saying no hello");
  server.close();
});

Deno.test("lanes: edge: a flooded message with no readable id is refused with no id", async () => {
  const runs: (() => void)[] = [];
  const server = new CollaborationServer({
    clock: new SimulatedClock(),
    scheduleWork: (run) => runs.push(run),
  });
  const flood = refusals(server);
  for (let index = 0; index < MAX_QUEUED_PER_CONNECTION; index++) {
    flood.send({ type: "renew", id: index + 1 });
  }
  for (const hostile of ["__proto__", null, { id: "constructor" }, { type: "presence" }]) {
    flood.send(hostile);
  }
  await settle();
  const limited = flood.refused.filter((refusal) => refusal.code === "rate_limited");
  assertEquals(limited.map((refusal) => refusal.id), [null, null, null, null]);
  server.close();
});
