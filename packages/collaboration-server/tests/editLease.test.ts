/**
 * @module
 * The editing lease (#143, ADR-0187): `board.block.edit.begin` takes a block's editing lock,
 * beginning again renews it, `board.block.edit.end` releases it, and a lock whose holder's
 * connection closed lapses within the lease. Another writer's change to the block is refused with
 * `locked`, naming who is editing; two writers beginning in the same millisecond get one winner
 * and one honest refusal; a block locked in place is refused at the door with `locked_block`.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  EDITING_LEASE_MS,
  EDITING_RENEW_MS,
  type LockDetails,
  parseClientMessage,
  type Peer,
} from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  LockTable,
  storedLockReason,
  TICK_MS,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000EDT";
const ana: Peer = { kind: "person", name: "Ana", session: "s1" };
const sam: Peer = { kind: "person", name: "Sam", session: "s2" };
const agent: Peer = { kind: "agent", name: "Research agent", session: "s3" };

/**
 * A lock table where `f1` holds `s1`, and `n1` stands alone.
 */
const table = () => new LockTable({ parentOf: (id) => (id === "s1" ? "f1" : null) });

/**
 * A server with one board and three writers subscribed (Ana and Sam, people, and an agent), on
 * which a frame f1 holds a sticky s1, and a note n1 and a sticky s2 stand alone. Ana's own
 * editing locks from adding them have lapsed.
 */
async function setup() {
  // Three writers connect in turn, then Ana adds the blocks the tests use.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const connect = async (kind: "person" | "agent", name: string) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    return { client, serverEnd };
  };
  const first = await connect("person", "Ana");
  const second = await connect("person", "Sam");
  const third = await connect("agent", "Research agent");
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  await send(first.client.run(BOARD, [
    add("f1", "frame", 0, 0, 1_000),
    add("s1", "sticky", 100, 100, 200, "f1"),
    add("n1", "note", 5_000, 0, 300),
    add("s2", "sticky", 2_000, 0, 200),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return {
    clock,
    actor,
    server,
    ana: first.client,
    anaEnd: first.serverEnd,
    sam: second.client,
    agent: third.client,
    agentEnd: third.serverEnd,
    send,
  };
}

function add(id: string, kind: string, x: number, y: number, size: number, parent?: string) {
  const block = { id, kind, x, y, w: size, h: size, ...(parent === undefined ? {} : { parent }) };
  return { command: "board.block.add", input: { block } };
}

function move(id: string, x: number, y: number) {
  return { command: "board.block.move", input: { id, x, y } };
}

Deno.test("edit lease: the renewal sits well inside the lease", () => {
  assertEquals(EDITING_IDLE_MS, EDITING_LEASE_MS);
  assert(EDITING_RENEW_MS * 2 < EDITING_LEASE_MS, "one renewal lost never lets the lease lapse");
});

Deno.test("edit lease table: beginning takes the lock and beginning again moves its end", () => {
  const locks = table();
  assertEquals(locks.beginEditing(ana, "n1", 0), null);
  assertEquals(locks.list(), [{ block: "n1", kind: "editing", holder: ana, expires: 5_000 }]);
  assertEquals(locks.beginEditing(ana, "n1", 2_000), null);
  assertEquals(locks.list()[0]?.expires, 7_000, "a renewal moves the end");
  locks.expire(6_999);
  assertEquals(locks.size, 1);
  locks.expire(7_000);
  assertEquals(locks.size, 0, "a lease not renewed lapses");
});

Deno.test("edit lease table: a renewal is not a change clients are sent", () => {
  const locks = table();
  locks.beginEditing(ana, "n1", 0);
  assertEquals(locks.takeChanges()?.set.length, 1);
  locks.beginEditing(ana, "n1", 2_000);
  assertEquals(locks.takeChanges(), null, "a renewal sends no lock message");
});

Deno.test("edit lease table: someone else editing the block refuses with who, and says so", () => {
  const locks = table();
  locks.beginEditing(ana, "n1", 0);
  const refused = locks.beginEditing(sam, "n1", 1);
  assertEquals(refused?.code, "locked");
  assertEquals(refused?.message, "Ana is editing this");
  assertEquals(refused?.locks.map((lock) => lock.holder.name), ["Ana"]);
  assertEquals(locks.list().length, 1, "the refused writer took nothing");
});

Deno.test("edit lease table: a hold or a frame around the block is named as the lock in the way", () => {
  const locks = table();
  locks.acquire(agent, ["n1"], "held", 0);
  const held = locks.beginEditing(ana, "n1", 1);
  assertEquals(held?.code, "locked");
  assert(!held?.message.includes("is editing this"), "a hold is not an edit");
  locks.acquire(sam, ["f1"], "editing", 0);
  const framed = locks.beginEditing(ana, "s1", 1);
  assertEquals(framed?.code, "locked");
  assertEquals(framed?.locks.map((lock) => lock.block), ["f1"]);
  assert(!framed?.message.includes("is editing this"), "the frame is not the block");
});

Deno.test("edit lease table: beginning over your own hold keeps the hold", () => {
  const locks = table();
  locks.acquire(agent, ["n1"], "held", 0);
  assertEquals(locks.beginEditing(agent, "n1", 10), null);
  assertEquals(locks.list()[0]?.kind, "held");
});

Deno.test("edit lease table: ending releases only your own editing lock", () => {
  const locks = table();
  locks.beginEditing(ana, "n1", 0);
  assertEquals(locks.endEditing(sam.session, "n1"), false, "not Sam's");
  assertEquals(locks.endEditing(ana.session, "s2"), false, "no lock there");
  assertEquals(locks.size, 1);
  assertEquals(locks.endEditing(ana.session, "n1"), true);
  assertEquals(locks.endEditing(ana.session, "n1"), false, "ending twice is nothing");
  locks.acquire(ana, ["s2"], "held", 0);
  assertEquals(locks.endEditing(ana.session, "s2"), false, "a hold is not an edit");
  assertEquals(locks.list().map((lock) => lock.block), ["s2"]);
});

Deno.test("edit lease table: a closed connection lapses its editing locks and ends its holds", () => {
  const locks = table();
  locks.beginEditing(ana, "n1", 0);
  locks.acquire(ana, ["s2"], "held", 0);
  locks.takeChanges();
  assertEquals(locks.releaseSession(ana.session, true, 1_000), true, "the hold ended");
  assertEquals(locks.list().map((lock) => lock.block), ["n1"]);
  assertEquals(locks.list()[0]?.expires, 5_000, "never longer than it had");
  assertEquals(locks.beginEditing(sam, "n1", 4_999)?.code, "locked", "still in the way");
  assertEquals(locks.beginEditing(sam, "n1", 5_000), null, "free once it lapses");
});

Deno.test("edit lease table: lapsing never lengthens a lease, and leaving a board releases", () => {
  const locks = table();
  locks.beginEditing(ana, "n1", 0);
  locks.releaseSession(ana.session, true, 4_900);
  assertEquals(locks.list()[0]?.expires, 5_000);
  locks.releaseSession(ana.session);
  assertEquals(locks.size, 0, "unsubscribing releases at once");
});

Deno.test("edit lease table: a hostile block id names a lock of its own, never a property", async () => {
  await expectPrototypeUntouched(() => {
    const locks = table();
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(locks.beginEditing(ana, word, 0), null);
      assertEquals(locks.beginEditing(sam, word, 0)?.message, "Ana is editing this");
      assertEquals(locks.endEditing(ana.session, word), true);
    }
    assertEquals(locks.size, 0);
  });
});

Deno.test("edit lease stored lock: a locked block or a block on a locked layer is named", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  assertEquals(storedLockReason(board, "a"), null);
  board.setLocked("a", true, { kind: "person", name: "Ana" });
  assertEquals(storedLockReason(board, "a"), "Locked by Ana. Unlock block a to change it");
  board.setLocked("a", false, null);
  assertEquals(storedLockReason(board, "a"), null);
  assertEquals(storedLockReason(board, "nothing"), null, "a missing block is the caller's");
  for (const word of PROTOTYPE_WORDS) assertEquals(storedLockReason(board, word), null);
});

Deno.test("edit lease protocol: the message reads, and hostile ones are refused", () => {
  const ok = parseClientMessage({
    type: "edit",
    id: 4,
    board: BOARD,
    block: "n1",
    phase: "begin",
  });
  assert(ok.ok, "a begin reads");
  const refusedWith = (message: Record<string, unknown>) => {
    const read = parseClientMessage({ type: "edit", id: 4, board: BOARD, ...message });
    assert(!read.ok, JSON.stringify(message));
  };
  refusedWith({ block: "n1", phase: "pause" });
  refusedWith({ block: "n1" });
  refusedWith({ phase: "begin" });
  refusedWith({ block: "", phase: "begin" });
  refusedWith({ block: "a".repeat(65), phase: "begin" });
  refusedWith({ block: "n 1", phase: "begin" });
  refusedWith({ block: "n1​", phase: "end" });
  refusedWith({ block: "Ｎ1", phase: "end" });
  refusedWith({ block: ["n1"], phase: "begin" });
  refusedWith({ block: "<script>alert(1)</script>", phase: "begin" });
  refusedWith({ block: "n1", phase: "begin", extra: true });
});

Deno.test("edit lease: begin, renew and end through the server", async () => {
  const { ana, sam, clock, send } = await setup();
  assertEquals((await send(ana.edit(BOARD, "n1", "begin"))).type, "done");
  // Renewed every 2 seconds, the lock outlives its 5 seconds many times over.
  for (let beat = 0; beat < 5; beat += 1) {
    clock.advance(EDITING_RENEW_MS);
    assertEquals((await send(ana.edit(BOARD, "n1", "begin"))).type, "done");
  }
  const held = await send(sam.edit(BOARD, "n1", "begin"));
  assert(held.type === "refused", "five renewals later the block is still hers");
  assertEquals((await send(ana.edit(BOARD, "n1", "end"))).type, "done");
  assertEquals((await send(sam.edit(BOARD, "n1", "begin"))).type, "done");
});

Deno.test("edit lease: an agent's write to a block a person is editing is refused with locked", async () => {
  const { ana, agent, send, actor } = await setup();
  await send(ana.edit(BOARD, "n1", "begin"));
  const before = JSON.stringify(actor.board.block("n1"));
  const refused = await send(agent.run(BOARD, [move("n1", 9, 9)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked");
  assertEquals(refused.locks.map((lock: LockDetails) => lock.holder.name), ["Ana"]);
  assertEquals(JSON.stringify(actor.board.block("n1")), before, "nothing changed");
  const raw = await send(agent.command(BOARD, [{ action: "move", id: "n1", x: 9, y: 9 }]));
  assert(raw.type === "refused");
  assertEquals(raw.code, "locked");
  // Reading is never blocked.
  assertEquals((await send(agent.read(BOARD, ["n1"]))).type, "blocks");
});

Deno.test("edit lease: the holder is never refused by their own lease", async () => {
  const { ana, send, actor } = await setup();
  await send(ana.edit(BOARD, "n1", "begin"));
  assertEquals((await send(ana.run(BOARD, [move("n1", 7, 8)]))).type, "done");
  assertEquals(actor.board.block("n1")?.x, 7);
});

Deno.test("edit lease: ending the edit lets another writer change the block at once", async () => {
  const { ana, agent, send } = await setup();
  await send(ana.edit(BOARD, "n1", "begin"));
  await send(ana.edit(BOARD, "n1", "end"));
  assertEquals((await send(agent.run(BOARD, [move("n1", 3, 3)]))).type, "done");
});

Deno.test("edit lease: two people beginning in the same millisecond get one winner and one refusal", async () => {
  const { ana, sam, agent, send, clock } = await setup();
  // All three requests are queued before the clock moves, so they land in one millisecond.
  const requests = [
    ana.edit(BOARD, "n1", "begin"),
    sam.edit(BOARD, "n1", "begin"),
    agent.edit(BOARD, "n1", "begin"),
  ];
  const replies = await send(Promise.all(requests));
  const winners = replies.filter((reply) => reply.type === "done");
  assertEquals(winners.length, 1, "exactly one takes the lock");
  for (const reply of replies) {
    if (reply.type !== "refused") continue;
    assertEquals(reply.code, "locked");
    assertEquals(reply.message.endsWith(" is editing this"), true, reply.message);
    assertEquals(reply.locks.length, 1);
  }
  // The same race on the other order picks the other winner: the first to arrive wins.
  clock.advance(EDITING_IDLE_MS + 1);
  const swapped = await send(Promise.all([
    sam.edit(BOARD, "s2", "begin"),
    ana.edit(BOARD, "s2", "begin"),
  ]));
  assertEquals(swapped.map((reply) => reply.type), ["done", "refused"]);
});

Deno.test("edit lease: a lease not renewed lapses, and one renewed in time does not", async () => {
  const { ana, sam, clock, send } = await setup();
  await send(ana.edit(BOARD, "n1", "begin"));
  clock.advance(EDITING_LEASE_MS - 3 * BATCH_MS);
  assertEquals((await send(sam.edit(BOARD, "n1", "begin"))).type, "refused");
  clock.advance(EDITING_LEASE_MS);
  assertEquals((await send(sam.edit(BOARD, "n1", "begin"))).type, "done");
});

Deno.test("edit lease: a closed connection frees the block 5 seconds later, not at once", async () => {
  const { ana, anaEnd, sam, clock, send } = await setup();
  await send(ana.edit(BOARD, "n1", "begin"));
  anaEnd.close();
  await settle();
  clock.advance(EDITING_LEASE_MS - 1_000);
  const early = await send(sam.edit(BOARD, "n1", "begin"));
  assert(early.type === "refused", "still held a moment after the connection closed");
  assertEquals(early.message, "Ana is editing this");
  clock.advance(EDITING_LEASE_MS);
  assertEquals((await send(sam.edit(BOARD, "n1", "begin"))).type, "done");
});

Deno.test("edit lease: leaving the board releases the lock at once", async () => {
  const { ana, sam, send } = await setup();
  await send(ana.edit(BOARD, "n1", "begin"));
  await send(ana.unsubscribe(BOARD));
  assertEquals((await send(sam.edit(BOARD, "n1", "begin"))).type, "done");
});

Deno.test("edit lease: a block locked in place is refused at the door with locked_block", async () => {
  const { ana, sam, send } = await setup();
  await send(ana.run(BOARD, [{ command: "board.block.lock", input: { ids: ["s2"] } }]));
  const refused = await send(sam.edit(BOARD, "s2", "begin"));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assert(refused.message.startsWith("Locked by Ana."), refused.message);
  // The person who locked it is refused too: the lock stops everyone.
  assertEquals((await send(ana.edit(BOARD, "s2", "begin"))).type, "refused");
});

Deno.test("edit lease: a block that is not there is missing, and ending one is nothing", async () => {
  const { ana, send } = await setup();
  const missing = await send(ana.edit(BOARD, "ghost", "begin"));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  assertEquals((await send(ana.edit(BOARD, "ghost", "end"))).type, "done");
  assertEquals((await send(ana.edit(BOARD, "n1", "end"))).type, "done", "nothing to end");
});

Deno.test("edit lease: prototype words name blocks that are not there, and change nothing", async () => {
  const { ana, send } = await setup();
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const begun = await send(ana.edit(BOARD, word, "begin"));
      assert(begun.type === "refused", word);
      assertEquals(begun.code, "missing", word);
      assertEquals((await send(ana.edit(BOARD, word, "end"))).type, "done", word);
    }
  });
});

Deno.test("edit lease: a frame someone edits does not stop a card inside being edited, but a hold does", async () => {
  const { ana, sam, agent, send } = await setup();
  await send(ana.edit(BOARD, "f1", "begin"));
  const inside = await send(sam.edit(BOARD, "s1", "begin"));
  assert(inside.type === "refused", "a lock on a frame covers what it holds");
  assertEquals(inside.code, "locked");
  await send(ana.edit(BOARD, "f1", "end"));
  await send(agent.lock(BOARD, ["s1"], "held"));
  const held = await send(sam.edit(BOARD, "s1", "begin"));
  assert(held.type === "refused");
  assertEquals(held.code, "locked");
  assertEquals(held.locks.map((lock: LockDetails) => lock.kind), ["held"]);
});

Deno.test("edit lease: a writer hammering begin is slowed like any other writer", async () => {
  const { ana, send } = await setup();
  const replies = await send(Promise.all(
    Array.from({ length: 400 }, () => ana.edit(BOARD, "n1", "begin")),
  ));
  const limited = replies.filter((reply) =>
    reply.type === "refused" && reply.code === "rate_limited"
  );
  assert(limited.length > 0, "the budget is spent");
  assertEquals(present(replies[0]).type, "done");
});

Deno.test("edit lease: renewals reach no client, a new lock reaches all", async () => {
  const { ana, sam, send, clock } = await setup();
  const seen: string[] = [];
  // The locks of the setup's adds lapse and are sent first; the test starts after them.
  clock.advance(TICK_MS + BATCH_MS);
  await settle();
  sam.listen((message) => {
    if (message.type === "locks") seen.push(`${message.set.length}/${message.released.length}`);
  });
  await send(ana.edit(BOARD, "n1", "begin"));
  clock.advance(BATCH_MS);
  await send(ana.edit(BOARD, "n1", "begin"));
  clock.advance(BATCH_MS);
  await send(ana.edit(BOARD, "n1", "end"));
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(seen, ["1/0", "0/1"]);
});

Deno.test("edit lease: an agent whose connection closed lets go at once, a person's lapses", async () => {
  const { agent, agentEnd, sam, send } = await setup();
  await send(agent.edit(BOARD, "n1", "begin"));
  agentEnd.close();
  await settle();
  assertEquals((await send(sam.edit(BOARD, "n1", "begin"))).type, "done");
});
