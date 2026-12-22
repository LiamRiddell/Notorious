/**
 * @module
 * The stored lock through the board actor (#132, ADR-0071): `board.block.lock`, `board.block.unlock`
 * and `board.block.unlock_all` are each one change and one undo step; a locked block refuses every
 * change but a connector with `locked_block` naming who locked it, for a person and an agent
 * alike; a locked frame locks itself alone, and a locked card goes with the unlocked frame that
 * carries it; an agent cannot unlock what a person locked; a hold someone has keeps a block from
 * being locked; locking what is locked changes nothing; hostile inputs are refused by schema; and
 * the writer, never the edit, is named as who locked a block.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_ARRANGED } from "@notorious/model";
import { type CommandCall, MAX_LOCKED_BLOCKS, parseClientMessage } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000KCK";

/**
 * A server with one board, the person Ana and an agent subscribed, and on the board: a frame f1
 * holding a frame f2 and a sticky s1, a sticky s3 inside f2, a sticky s2 on its own, a note n1
 * far off, and a connector c1 from s1 to n1.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["agent", "Research agent"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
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
    add("f1", "frame", 0, 0, 1_000),
    add("f2", "frame", 100, 100, 500, "f1"),
    add("s1", "sticky", 700, 100, 200, "f1"),
    add("s3", "sticky", 150, 150, 200, "f2"),
    add("s2", "sticky", 2_000, 0, 200),
    add("n1", "note", 5_000, 0, 300),
    { command: "board.connector.add", input: { id: "c1", from: "s1", to: "n1" } },
  ]));
  // The person's editing locks on what they added end, so the agent may change it.
  clock.advance(EDITING_IDLE_MS + 1);
  const idle = () => clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock, idle };
}

/**
 * A call that adds a block of a kind at a place, `size` square, inside `parent` when given.
 */
function add(
  id: string,
  kind: string,
  x: number,
  y: number,
  size: number,
  parent?: string,
): CommandCall {
  const block = { id, kind, x, y, w: size, h: size, ...(parent === undefined ? {} : { parent }) };
  return { command: "board.block.add", input: { block } };
}

/**
 * The call that locks, or unlocks, blocks.
 */
function lock(ids: readonly string[], locked = true): CommandCall {
  return { command: locked ? "board.block.lock" : "board.block.unlock", input: { ids } };
}

/**
 * The call that moves a block to x, y.
 */
function move(id: string, x: number, y: number): CommandCall {
  return { command: "board.block.move", input: { id, x, y } };
}

/**
 * Every command that changes a block, as a call on block `id`. Arranging a locked block is the
 * arranging plugin's, tested with its commands in the app (`apps/desktop/tests/arrangeCommand.test.ts`).
 */
function changesOf(id: string): readonly CommandCall[] {
  return [
    move(id, 1, 1),
    { command: "board.block.resize", input: { id, w: 300, h: 300 } },
    { command: "board.block.rename", input: { id, title: "Renamed" } },
    { command: "board.block.collapse", input: { ids: [id] } },
    { command: "board.block.reparent", input: { id, parent: null } },
    { command: "board.text.insert", input: { id, at: 0, text: "x" } },
    { command: "board.block.style", input: { ids: [id], patch: { textAlign: "left" } } },
    { command: "board.block.remove", input: { id } },
  ];
}

Deno.test("lock command: one change and one undo; the block names who locked it", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [lock(["s1", "s2"])]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(actor.board.block("s1")?.locked, true);
  assertEquals(actor.board.block("s1")?.lockedBy, { kind: "person", name: "Ana" });
  // Every replica reads the lock, and a read answers it.
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(agent.replica(BOARD)?.block("s2")?.locked, true);
  const read = await send(agent.read(BOARD, ["s1"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks[0]?.lockedBy, { kind: "person", name: "Ana" });
  // Undo of a lock unlocks; redo locks again.
  await send(person.history(BOARD, "undo"));
  assertEquals([actor.board.block("s1")?.locked, actor.board.block("s2")?.locked], [false, false]);
  assertEquals(actor.board.block("s1")?.lockedBy, null);
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.block("s2")?.locked, true);
});

Deno.test("lock command: a locked block refuses every change, for a person and an agent", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [lock(["s2"])]));
  idle();
  const before = JSON.stringify(actor.board.block("s2"));
  for (const writer of [agent, person]) {
    for (const call of changesOf("s2")) {
      const refused = await send(writer.run(BOARD, [call]));
      assert(refused.type === "refused", call.command);
      assertEquals(refused.code, "locked_block", call.command);
      assert(refused.message.startsWith("Locked by Ana."), refused.message);
    }
  }
  assertEquals(JSON.stringify(actor.board.block("s2")), before);
  // A raw edit off the wire is held to the same rule.
  const raw = await send(agent.command(BOARD, [{ action: "move", id: "s2", x: 9, y: 9 }]));
  assert(raw.type === "refused");
  assertEquals(raw.code, "locked_block");
  // A command that unlocks first may change it, as one change.
  const both = await send(person.run(BOARD, [lock(["s2"], false), move("s2", 3_000, 0)]));
  assertEquals(both.type, "done");
  assertEquals(actor.board.block("s2")?.x, 3_000);
});

Deno.test("lock command: a locked board link keeps the board it opens until unlocked", async () => {
  const { actor, person, agent, send, idle } = await setup();
  const [budget, flights] = ["01JB8Q00000000000000000BGT", "01JB8Q00000000000000000NXT"];
  const block = { id: "l1", kind: "boardLink", x: 0, y: 3_000, w: 320, h: 220, target: budget };
  await send(person.run(BOARD, [{ command: "board.block.add", input: { block } }, lock(["l1"])]));
  idle();
  const retarget: CommandCall = {
    command: "board.link.retarget",
    input: { block: "l1", target: flights },
  };
  for (const writer of [agent, person]) {
    const refused = await send(writer.run(BOARD, [retarget]));
    assert(refused.type === "refused");
    assertEquals(refused.code, "locked_block");
  }
  const raw = await send(agent.command(BOARD, [{ action: "target", id: "l1", target: flights }]));
  assert(raw.type === "refused");
  assertEquals(raw.code, "locked_block");
  assertEquals(actor.board.block("l1")?.target, budget);
  // Unlocked first, in the same change, it re-points.
  const both = await send(person.run(BOARD, [lock(["l1"], false), retarget]));
  assertEquals(both.type, "done");
  assertEquals(actor.board.block("l1")?.target, flights);
});

Deno.test("lock command: connectors, copies and drops into a locked frame are allowed", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [lock(["s1", "f1"])]));
  idle();
  const connected = await send(agent.run(BOARD, [{
    command: "board.connector.add",
    input: { id: "c2", from: "s2", to: "s1" },
  }]));
  assertEquals(connected.type, "done", "a connector can be drawn to a locked sticky");
  const removed = await send(agent.run(BOARD, [{
    command: "board.connector.remove",
    input: { id: "c1" },
  }]));
  assertEquals(removed.type, "done");
  const copied = await send(agent.run(BOARD, [{
    command: "board.block.duplicate",
    input: { blocks: ["s1"], direction: "down" },
  }]));
  assert(copied.type === "done");
  const copy = present(copied.created?.[0], "the copy");
  assertEquals(actor.board.block(copy)?.locked, false, "the copy of a locked block is unlocked");
  // A new block, and an unlocked one, may go into a locked frame.
  const dropped = await send(agent.run(BOARD, [
    add("d1", "sticky", 300, 300, 100, "f1"),
    { command: "board.block.reparent", input: { id: "s2", parent: "f1" } },
  ]));
  assertEquals(dropped.type, "done");
  assertEquals(actor.board.block("s2")?.parent, "f1");
});

Deno.test("lock command: locking a frame leaves what it holds free, and the frame stays put", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [lock(["f1"])]));
  idle();
  assertEquals(actor.board.block("s1")?.locked, false);
  assertEquals((await send(agent.run(BOARD, [move("s1", 720, 120)]))).type, "done");
  const refused = await send(agent.run(BOARD, [move("f1", 50, 50)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assertEquals(actor.board.block("f1")?.x, 0);
});

Deno.test("lock command: an unlocked frame carries a locked card, nested frames too", async () => {
  const { actor, person, send, idle } = await setup();
  await send(person.run(BOARD, [lock(["s1", "s3"])]));
  idle();
  // The frame and everything in it move by the same distance, as a drag of the frame sends.
  const carried = await send(person.run(BOARD, [
    move("f1", 10, 20),
    move("f2", 110, 120),
    move("s1", 710, 120),
    move("s3", 160, 170),
  ]));
  assertEquals(carried.type, "done");
  assertEquals([actor.board.block("s3")?.x, actor.board.block("s3")?.y], [160, 170]);
  // Moved further than its frame, or on its own, the locked card is refused.
  for (const calls of [[move("f1", 20, 20), move("s1", 900, 900)], [move("s1", 0, 0)]]) {
    const refused = await send(person.run(BOARD, calls));
    assert(refused.type === "refused");
    assertEquals(refused.code, "locked_block");
  }
  // A locked frame carries nothing: its move is refused before what it holds.
  await send(person.run(BOARD, [lock(["s1"], false), lock(["f1"])]));
  const refused = await send(person.run(BOARD, [move("f1", 30, 30), move("s1", 730, 130)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
});

Deno.test("lock command: an agent cannot unlock a person's lock; people can unlock anything", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [lock(["s1"])]));
  await send(agent.run(BOARD, [lock(["s2"])]));
  idle();
  const refused = await send(agent.run(BOARD, [lock(["s1"], false)]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "not_allowed");
  assert(refused.message.startsWith("Locked by Ana, a person"), refused.message);
  const all = await send(agent.run(BOARD, [{ command: "board.block.unlock_all", input: {} }]));
  assert(all.type === "refused");
  assertEquals(all.code, "not_allowed");
  assertEquals(actor.board.block("s2")?.locked, true, "refused whole");
  // An agent unlocks an agent's lock; a person unlocks anyone's.
  assertEquals((await send(agent.run(BOARD, [lock(["s2"], false)]))).type, "done");
  await send(agent.run(BOARD, [lock(["s2"])]));
  idle();
  assertEquals((await send(person.run(BOARD, [lock(["s1", "s2"], false)]))).type, "done");
  assertEquals(actor.board.lockedBlocks(), []);
});

Deno.test("lock command: what is already so changes nothing and keeps no undo step", async () => {
  const { actor, person, send } = await setup();
  const before = actor.board.document.changeCount();
  const unlocked = await send(person.run(BOARD, [lock(["s1"], false)]));
  assert(unlocked.type === "done");
  assertEquals(unlocked.seq, null);
  const none = await send(person.run(BOARD, [{ command: "board.block.unlock_all", input: {} }]));
  assert(none.type === "done");
  assertEquals(none.seq, null);
  assertEquals(actor.board.document.changeCount(), before);
  await send(person.run(BOARD, [lock(["s1"])]));
  const again = await send(person.run(BOARD, [lock(["s1"])]));
  assert(again.type === "done");
  assertEquals(again.seq, null, "locking a locked block changes nothing");
  // The last step undone is the lock, not a lock that changed nothing.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("s1")?.locked, false);
});

Deno.test("lock command: undo of an edit made before a lock is refused, naming the lock", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [move("s2", 2_100, 0)]));
  idle();
  await send(agent.run(BOARD, [lock(["s2"])]));
  idle();
  const refused = await send(person.history(BOARD, "undo"));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assert(refused.message.startsWith("Locked by Research agent."), refused.message);
  assertEquals(actor.board.block("s2")?.x, 2_100);
  // The step is dropped: only the person's first change, the setup, is left to undo.
  assertEquals(refused.history, { undo: 1, redo: 0, undoLabel: "Add a block" });
});

Deno.test("lock command: a hold someone has keeps a block from being locked", async () => {
  const { actor, person, agent, send } = await setup();
  assertEquals((await send(agent.lock(BOARD, ["s2"]))).type, "done");
  const refused = await send(person.run(BOARD, [lock(["s2"])]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked");
  assertEquals(refused.locks.map((held) => held.holder.name), ["Research agent"]);
  assertEquals(actor.board.block("s2")?.locked, false);
  // The person breaks the agent's hold first, then locks.
  assertEquals((await send(person.breakLocks(BOARD, ["s2"]))).type, "done");
  assertEquals((await send(person.run(BOARD, [lock(["s2"])]))).type, "done");
});

Deno.test("lock command: breaking on a block in a held frame frees the block (#477)", async () => {
  const { actor, person, agent, send } = await setup();
  // The agent holds frame f2; s3 sits inside it, so the person's change to s3 is refused.
  assertEquals((await send(agent.lock(BOARD, ["f2"]))).type, "done");
  const refused = await send(person.run(BOARD, [move("s3", 160, 160)]));
  assert(refused.type === "refused" && refused.code === "locked");
  assertEquals(refused.locks.map((held) => held.block), ["f2"]);
  // Breaking on s3 is answered done, and then s3 changes.
  assertEquals((await send(person.breakLocks(BOARD, ["s3"]))).type, "done");
  assertEquals((await send(person.run(BOARD, [move("s3", 160, 160)]))).type, "done");
  assertEquals(actor.board.block("s3")?.x, 160);
});

Deno.test("lock command: hostile inputs are refused and change nothing", async () => {
  const { actor, agent, send } = await setup();
  const before = actor.board.document.changeCount();
  const inputs: unknown[] = [
    { ids: [] },
    { ids: ["s1", "s1"] },
    { ids: "s1" },
    { ids: ["s1"], extra: true },
    { ids: Array.from({ length: MAX_LOCKED_BLOCKS + 1 }, (_, at) => `b${at}`) },
    { ids: ["../s1"] },
    { ids: ["sс"] },
    { ids: ["<script>alert(1)</script>"] },
    JSON.parse('{"ids":["s1"],"__proto__":{"ids":["s2"]}}'),
  ];
  await expectPrototypeUntouched(async () => {
    for (const input of inputs) {
      for (const command of ["board.block.lock", "board.block.unlock"]) {
        const refused = await send(agent.run(BOARD, [{ command, input }]));
        assertEquals(refused.type, "refused", JSON.stringify(input).slice(0, 80));
      }
    }
    for (const word of PROTOTYPE_WORDS) {
      const refused = await send(agent.run(BOARD, [lock([word])]));
      assert(refused.type === "refused", word);
      assertEquals(refused.code, "missing", word);
    }
    const extra = await send(agent.run(BOARD, [{
      command: "board.block.unlock_all",
      input: { ids: ["s1"] },
    }]));
    assertEquals(extra.type, "refused");
  });
  assertEquals(actor.board.document.changeCount(), before);
  // A raw lock edit cannot name who locked: the writer is named, never the edit.
  const forged = parseClientMessage({
    type: "command",
    id: 1,
    board: BOARD,
    operations: [{
      action: "lock",
      id: "s1",
      locked: true,
      lockedBy: { kind: "person", name: "X" },
    }],
    note: null,
  });
  assertEquals(forged.ok, false);
  await send(agent.command(BOARD, [{ action: "lock", id: "s1", locked: true }]));
  assertEquals(actor.board.block("s1")?.lockedBy, { kind: "agent", name: "Research agent" });
  assert(MAX_LOCKED_BLOCKS >= MAX_ARRANGED);
});

Deno.test("lock command: unlock all on 10,000 blocks is one change, and one undo locks them again", async () => {
  const { actor, person, send } = await setup();
  const ids = Array.from({ length: 10_000 }, (_, at) => `m${at}`);
  for (let start = 0; start < ids.length; start += 500) {
    const calls = ids.slice(start, start + 500).map((id) => add(id, "note", 0, 0, 100));
    assertEquals((await send(person.run(BOARD, calls))).type, "done");
  }
  assertEquals((await send(person.run(BOARD, [lock(ids)]))).type, "done");
  assertEquals(actor.board.lockedBlocks().length, 10_000);
  const before = actor.seq;
  const done = await send(person.run(BOARD, [{ command: "board.block.unlock_all", input: {} }]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(actor.seq, before + 1, "one change");
  assertEquals(actor.board.lockedBlocks(), []);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.lockedBlocks().length, 10_000);
});

Deno.test("lock command: unlock all reads each lock once, and its undo locks every block again (#132)", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [lock(["s1", "n1"])]));
  await send(agent.run(BOARD, [lock(["s2"])]));
  idle();
  const done = await send(person.run(BOARD, [{ command: "board.block.unlock_all", input: {} }]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(actor.board.lockedBlocks(), []);
  assertEquals(actor.board.block("s1")?.lockedBy, null);
  // Undoing an unlock locks again in the name of whoever undoes it (ADR-0071).
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.lockedBlocks().toSorted(), ["n1", "s1", "s2"]);
  assertEquals(actor.board.lockOf("s2")?.by, { kind: "person", name: "Ana" });
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.lockedBlocks(), []);
});

Deno.test("lock command: realistic: a refused run keeps nothing for the next one", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [lock(["s1"])]));
  await send(agent.run(BOARD, [lock(["s2"])]));
  idle();
  const refused = await send(agent.run(BOARD, [{ command: "board.block.unlock_all", input: {} }]));
  assert(refused.type === "refused");
  // The person unlocks their own block between the agent's two runs.
  await send(person.run(BOARD, [lock(["s1"], false)]));
  idle();
  const done = await send(agent.run(BOARD, [{ command: "board.block.unlock_all", input: {} }]));
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(actor.board.lockedBlocks(), []);
  // A lock and an edit of the block in one run: the run plans and changes with the same reads,
  // and the lock made first refuses the edit after it, whole.
  idle();
  const locked = await send(person.run(BOARD, [lock(["s2"]), move("s2", 9, 9)]));
  assert(locked.type === "refused", JSON.stringify(locked));
  assertEquals(actor.board.lockedBlocks(), []);
});
