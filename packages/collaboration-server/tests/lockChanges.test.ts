/**
 * Lock changes as deltas (#458): the lock table records which blocks' locks changed, the actor
 * sends only those, and every client's table still agrees with the server's.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { LockDetails, Peer, ServerMessage, Writer } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  LockTable,
  TICK_MS,
} from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRK";
const person: Peer = { kind: "person", name: "Sam", session: "s1" };
const agent: Peer = { kind: "agent", name: "Agent 1", session: "s2" };

/**
 * A lock table over blocks that sit in no frame.
 */
const table = () => new LockTable({ parentOf: () => null });

/**
 * Each lock without its expiry. An agent's lease is renewed while it works without a message
 * (the protocol says a lock ends at `expires` unless renewed), so a client's expiry for a held
 * lease can be older than the server's; who holds what, and how, always agrees.
 */
const withoutExpiry = (locks: readonly LockDetails[]) =>
  locks.map(({ block, kind, holder }) => ({ block, kind, holder }));

/**
 * The blocks of `locks`, in order.
 */
const blocksOf = (locks: readonly LockDetails[]) => locks.map((entry) => entry.block);

Deno.test("lock table changes: nothing changed answers null, and a take clears what it gave", () => {
  const locks = table();
  assertEquals(locks.takeChanges(), null);
  locks.acquire(agent, ["b", "a"], "held", 0);
  const first = present(locks.takeChanges());
  assertEquals(blocksOf(first.set), ["a", "b"]);
  assertEquals(first.released, []);
  assertEquals(locks.takeChanges(), null, "a second take gives nothing");
});

Deno.test("lock table changes: releases, expiry, leaving and a break each name the blocks freed", () => {
  const locks = table();
  locks.acquire(agent, ["a", "b", "c"], "held", 0);
  locks.touch(person, ["e"], 0);
  locks.takeChanges();
  locks.release(agent.session, ["a"]);
  assertEquals(locks.takeChanges(), { set: [], released: ["a"] });
  locks.expire(EDITING_IDLE_MS);
  assertEquals(locks.takeChanges(), { set: [], released: ["e"] });
  locks.breakLocks(person, ["b"], 1);
  assertEquals(locks.takeChanges(), { set: [], released: ["b"] });
  locks.releaseSession(agent.session);
  assertEquals(locks.takeChanges(), { set: [], released: ["c"] });
});

Deno.test("lock table changes: an edit renewing its own lock is not a change; a new one is", () => {
  const locks = table();
  assert(locks.touch(agent, ["a"], 0));
  assertEquals(blocksOf(present(locks.takeChanges()).set), ["a"]);
  assertEquals(locks.touch(agent, ["a"], 1_000), false);
  assertEquals(locks.takeChanges(), null, "typing in one note sends no lock message per key");
  // The renewal still moved the expiry, so the lock lasts from the last edit.
  assertEquals(locks.expire(EDITING_IDLE_MS + 500), false);
  assertEquals(locks.list()[0]?.expires, 1_000 + EDITING_IDLE_MS);
});

Deno.test("lock table changes: a lock taken and freed between two takes is only freed", () => {
  const locks = table();
  locks.acquire(agent, ["a"], "held", 0);
  locks.release(agent.session, ["a"]);
  assertEquals(locks.takeChanges(), { set: [], released: ["a"] });
  // A refused request changes nothing at all.
  locks.acquire(person, ["b"], "held", 0);
  locks.takeChanges();
  assertEquals(locks.acquire(agent, ["b"], "held", 1)?.code, "locked");
  assertEquals(locks.takeChanges(), null);
});

Deno.test("lock table changes: hostile: blocks named like inherited properties are ordinary", async () => {
  await expectPrototypeUntouched(() => {
    const locks = table();
    locks.acquire(agent, [...PROTOTYPE_WORDS], "held", 0);
    assertEquals(present(locks.takeChanges()).set.length, new Set(PROTOTYPE_WORDS).size);
    locks.releaseSession(agent.session);
    assertEquals(present(locks.takeChanges()).released.length, new Set(PROTOTYPE_WORDS).size);
  });
});

/**
 * A server on a board of `blocks` notes and a connected, subscribed client for each writer,
 * with each client's `locks` messages kept.
 */
async function setup(writers: Writer[], blocks = 20) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = Board.create();
  for (let index = 0; index < blocks; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 1, h: 1 });
  }
  const actor = server.openBoard(BOARD, board);
  const clients: CollaborationClient[] = [];
  const messages: ServerMessage[][] = [];
  for (const writer of writers) clients.push(await join(server, writer, messages));
  const step = async (ms = BATCH_MS) => {
    await settle();
    clock.advance(ms);
    await settle();
  };
  return { server, actor, clients, messages, step };
}

/**
 * Connects and subscribes one writer, keeping the lock messages it receives.
 */
async function join(
  server: CollaborationServer,
  writer: Writer,
  messages: ServerMessage[][],
): Promise<CollaborationClient> {
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const received: ServerMessage[] = [];
  messages.push(received);
  client.listen((message) => {
    if (message.type === "locks") received.push(message);
  });
  const hello = client.hello(writer);
  await settle();
  await hello;
  const subscribed = client.subscribe(BOARD);
  await settle();
  await subscribed;
  return client;
}

Deno.test("lock changes: a new lock among hundreds sends one lock, and every client agrees", async () => {
  const { actor, clients, messages, step } = await setup([
    { kind: "person", name: "Sam" },
    { kind: "agent", name: "Agent 1" },
    { kind: "agent", name: "Agent 2" },
  ], 300);
  const [, first, second] = clients.map((client) => present(client));
  const many = Array.from({ length: 299 }, (_, index) => `n${index}`);
  const taken = present(first).lock(BOARD, many);
  await step();
  await taken;
  const one = present(second).lock(BOARD, ["n299"]);
  await step();
  await one;
  const last = present(messages[0]).at(-1);
  assert(last?.type === "locks");
  assertEquals(blocksOf(last.set), ["n299"], "only the new lock travels");
  for (const client of clients) {
    assertEquals(withoutExpiry(client.locks(BOARD)), withoutExpiry(actor.locks()));
  }
  assertEquals(actor.locks().length, 300);
});

Deno.test("lock changes: edits, releases, expiry and a writer leaving keep every table the server's", async () => {
  const { actor, clients, step } = await setup([
    { kind: "person", name: "Sam" },
    { kind: "agent", name: "Agent 1" },
    { kind: "agent", name: "Agent 2" },
  ]);
  const [person, first, second] = clients.map((client) => present(client));
  const moved = present(person).command(BOARD, [{ action: "move", id: "n1", x: 5, y: 5 }]);
  const held = present(first).lock(BOARD, ["n2", "n3"]);
  const raced = present(second).lock(BOARD, ["n3", "n4"]);
  await step();
  await Promise.all([moved, held, raced]);
  const agree = () => {
    for (const client of clients) {
      assertEquals(withoutExpiry(client.locks(BOARD)), withoutExpiry(actor.locks()));
    }
  };
  agree();
  assertEquals(blocksOf(actor.locks()), ["n1", "n2", "n3"], "the race for n3 took all or none");
  const freed = present(first).unlock(BOARD, ["n2"]);
  await step();
  await freed;
  agree();
  // The editing lock on n1 ends after a pause; the agent leaving frees n3.
  await step(EDITING_IDLE_MS + TICK_MS);
  present(first).close();
  await step();
  assertEquals(actor.locks(), []);
  assertEquals(present(person).locks(BOARD), []);
  assertEquals(present(second).locks(BOARD), []);
});

Deno.test("lock changes: a writer joining later gets the whole table, then only changes", async () => {
  const { server, actor, clients, messages, step } = await setup([
    { kind: "agent", name: "Agent 1" },
  ]);
  const taken = present(clients[0]).lock(BOARD, ["n0", "n1", "n2"]);
  await step();
  await taken;
  const late = await join(server, { kind: "person", name: "Sam" }, messages);
  assertEquals(
    withoutExpiry(late.locks(BOARD)),
    withoutExpiry(actor.locks()),
    "subscribed carries every lock",
  );
  assertEquals(present(messages[1]), [], "and no lock message was needed for it");
  const more = present(clients[0]).lock(BOARD, ["n5"]);
  await step();
  await more;
  assertEquals(withoutExpiry(late.locks(BOARD)), withoutExpiry(actor.locks()));
  assertEquals(blocksOf(late.locks(BOARD)), ["n0", "n1", "n2", "n5"]);
});

Deno.test("lock changes: a lock taken and freed within one batch reaches clients as freed", async () => {
  const { actor, clients, messages, step } = await setup([
    { kind: "person", name: "Sam" },
    { kind: "agent", name: "Agent 1" },
  ]);
  const agentClient = present(clients[1]);
  const taken = agentClient.lock(BOARD, ["n7"]);
  const freed = agentClient.unlock(BOARD, ["n7"]);
  await step();
  await Promise.all([taken, freed]);
  const sent = present(messages[0]).at(-1);
  assert(sent?.type === "locks");
  assertEquals(sent.set, []);
  assertEquals(sent.released, ["n7"]);
  assertEquals(withoutExpiry(present(clients[0]).locks(BOARD)), withoutExpiry(actor.locks()));
});
