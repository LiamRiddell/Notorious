/**
 * @module
 * The stored lock on the board (#132, ADR-0071): a block locks and unlocks naming who locked it,
 * reads that back leniently from a hostile document, lists its locked blocks without reading any
 * whole, and two replicas locking, unlocking and moving one block at once agree. The lock rule says
 * which edits a lock refuses: every change to the block but a connector, a locked card carried by
 * its moving frame excepted, and an agent's unlocking of a person's lock.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { BoardOperation } from "@notorious/protocol";
import { LoroMap } from "loro-crdt";
import {
  type BlockLock,
  Board,
  BoardError,
  CrdtDocument,
  lockedTarget,
  type LockLookup,
  lockRefusal,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const ANA = Object.freeze({ kind: "person", name: "Ana" } as const);
const AGENT = Object.freeze({ kind: "agent", name: "Research agent" } as const);

/**
 * A board with a frame f1 holding a frame f2 and a sticky s1, a sticky s2 inside f2, and a note n1
 * on its own.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 1_000, h: 1_000 });
  made.addBlock({ id: "f2", kind: "frame", x: 100, y: 100, w: 500, h: 500, parent: "f1" });
  made.addBlock({ id: "s1", kind: "sticky", x: 700, y: 100, w: 200, h: 200, parent: "f1" });
  made.addBlock({ id: "s2", kind: "sticky", x: 150, y: 150, w: 200, h: 200, parent: "f2" });
  made.addBlock({ id: "n1", kind: "note", x: 5_000, y: 0, w: 300, h: 200 });
  made.commit();
  return made;
}

/**
 * A second replica of a board, from everything the first has.
 */
function replicaOf(source: Board): Board {
  const document = CrdtDocument.create();
  document.import(source.document.exportSince(null));
  return Board.open(document);
}

/**
 * The lock rule's view of a board, as it is.
 */
function lookupOf(source: Board): LockLookup {
  return {
    lockOf: (id) => source.lockOf(id),
    connectorLockOf: (id) => source.connectorLockOf(id),
    lockedLineOn: (id) => source.connectorsTouching(id).find((line) => line.locked === true)?.id,
    parentOf: (id) => source.parentOf(id),
    placeOf: (id) => source.placeOf(id),
  };
}

/**
 * What the lock rule answers for one edit by `writer`, the command's moves being `moves`.
 */
function refusalOf(
  source: Board,
  operation: BoardOperation,
  writer: { readonly kind: "person" | "agent"; readonly name: string } = ANA,
  moves: readonly BoardOperation[] = [operation],
): string | null {
  const byBlock = new Map<string, { x: number; y: number }>();
  for (const move of moves) if (move.action === "move") byBlock.set(move.id, move);
  return lockRefusal(operation, 0, writer, byBlock, lookupOf(source))?.code ?? null;
}

Deno.test("block lock: a block locks naming who, unlocks naming nobody, and reads back", () => {
  const made = board();
  assertEquals(made.lockOf("s1"), { locked: false, by: null });
  made.setLocked("s1", true, ANA);
  made.commit();
  assertEquals(made.lockOf("s1"), { locked: true, by: ANA });
  assertEquals(made.isLocked("s1"), true);
  assertEquals([made.block("s1")?.locked, made.block("s1")?.lockedBy], [true, ANA]);
  assertEquals(made.blocks().get("s1")?.lockedBy, ANA);
  assertEquals(made.lockedBlocks(), ["s1"]);
  made.setLocked("s1", false, ANA);
  assertEquals(made.block("s1")?.lockedBy, null, "an unlocked block names nobody");
  assertEquals(made.lockedBlocks(), []);
  // A lock with no owner reads as locked by nobody known.
  made.setLocked("n1", true, null);
  assertEquals(made.lockOf("n1"), { locked: true, by: null });
});

Deno.test("block lock: hostile ids and owners are refused, and the prototype is untouched", async () => {
  const made = board();
  // A prototype word is no block: nothing is locked, read or placed.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => made.setLocked(word, true, ANA), BoardError);
      assertEquals(made.lockOf(word), undefined);
      assertEquals(made.isLocked(word), undefined);
      assertEquals(made.placeOf(word), undefined);
    }
  });
  // An owner that is not a person or an agent with a short name is refused before any write.
  const owners: unknown[] = [
    { kind: "robot", name: "Ana" },
    { kind: "person", name: "x".repeat(200) },
    { kind: "person" },
    { kind: "person", name: "Ana", extra: true },
    "Ana",
  ];
  for (const owner of owners) {
    const refused = assertThrows(
      () => Reflect.apply(made.setLocked, made, ["s1", true, owner]),
      BoardError,
    );
    assertEquals(refused.problem, "bad_text", JSON.stringify(owner));
  }
  const notBoolean = assertThrows(
    () => Reflect.apply(made.setLocked, made, ["s1", "yes", ANA]),
    BoardError,
  );
  assertEquals(notBoolean.problem, "bad_number");
  assertEquals(made.block("s1")?.locked, false, "nothing was written");
});

Deno.test("block lock: a hostile document's lock fields read leniently, keeping the block", () => {
  const made = board();
  const blocks = loroOf(made.document).getMap("blocks");
  const set = (id: string, key: string, value: unknown) => {
    const block = blocks.get(id);
    if (block instanceof LoroMap) Reflect.apply(block.set, block, [key, value]);
  };
  set("s1", "locked", "yes");
  set("s2", "locked", true);
  set("s2", "lockedBy", { kind: "person", name: "Ana", __proto__: { polluted: true } });
  set("n1", "locked", false);
  set("n1", "lockedBy", ANA);
  made.commit();
  assertEquals(made.block("s1")?.locked, false, "a lock that is not true is no lock");
  assertEquals(made.block("s2")?.locked, true);
  assertEquals(made.lockOf("s2")?.locked, true);
  assertEquals(made.block("n1")?.lockedBy, null, "an unlocked block names nobody");
  assertEquals(made.lockedBlocks(), ["s2"]);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});

Deno.test("block lock: a hostile document reads the same through a walk kept for a command (#132)", () => {
  const made = board();
  const blocks = loroOf(made.document).getMap("blocks");
  const set = (id: string, key: string, value: unknown) => {
    const block = blocks.get(id);
    if (block instanceof LoroMap) Reflect.apply(block.set, block, [key, value]);
  };
  // A flag that is not true, an owner that is not one, and a locked block of no known kind.
  set("s1", "locked", "yes");
  set("s2", "locked", true);
  set("s2", "lockedBy", { kind: "person", name: 7 });
  set("n1", "locked", false);
  set("n1", "lockedBy", ANA);
  const odd = blocks.setContainer("x1", new LoroMap());
  odd.set("kind", "not a kind");
  odd.set("locked", true);
  made.commit();
  // Each read through handles kept from the walk answers what a plain read answers.
  const ids = ["s1", "s2", "n1", "x1", "missing"];
  const plain = ids.map((id) => [made.lockOf(id), made.isLocked(id)]);
  const kept = made.indexed(() => {
    assertEquals(made.lockedBlocks(), ["s2"], "a block of no kind is never listed");
    return ids.map((id) => [made.lockOf(id), made.isLocked(id)]);
  });
  assertEquals(kept, plain);
  assertEquals(made.lockOf("s2"), { locked: true, by: null }, "an owner that is not one is nobody");
  // A later version's block reads its own lock, which a move of it must respect (#1570).
  assertEquals(made.lockOf("x1"), { locked: true, by: null });
});

Deno.test("block lock: concurrent lock and move, and lock and unlock, converge on every replica", () => {
  const first = board();
  const second = replicaOf(first);
  first.setLocked("s1", true, ANA);
  first.commit();
  second.moveBlock("s1", 800, 120);
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.block("s1"), second.block("s1"));
  assertEquals([first.block("s1")?.locked, first.block("s1")?.x], [true, 800]);
  // One replica unlocks while the other locks again in an agent's name: both settle on one.
  first.setLocked("s1", false, ANA);
  first.commit();
  second.setLocked("s1", true, AGENT);
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.blocks(), second.blocks());
  assertEquals(first.lockedBlocks(), second.lockedBlocks());
});

Deno.test("lock rule: which block each edit changes", () => {
  const targets: [BoardOperation, string | null][] = [
    [{ action: "move", id: "a", x: 0, y: 0 }, "a"],
    [{ action: "resize", id: "a", w: 1, h: 1 }, "a"],
    [{ action: "title", id: "a", title: "" }, "a"],
    [{ action: "collapse", id: "a", collapsed: true }, "a"],
    [{ action: "parent", id: "a", parent: "f" }, "a"],
    [{ action: "insert", id: "a", at: 0, text: "x" }, "a"],
    [{ action: "delete", id: "a", at: 0, length: 1 }, "a"],
    [{ action: "remove", id: "a" }, "a"],
    [{ action: "style", id: "a", style: {} }, "a"],
    [{ action: "z", item: "block", id: "a", z: "V" }, "a"],
    [{ action: "z", item: "connector", id: "c", z: "V" }, null],
    [
      { action: "add", block: { id: "b", kind: "note", x: 0, y: 0, w: 1, h: 1, parent: "a" } },
      null,
    ],
    [{ action: "connect", id: "c", from: "a", to: "b" }, null],
    [{ action: "disconnect", id: "c" }, null],
    [{ action: "lock", id: "a", locked: true }, null],
  ];
  for (const [operation, target] of targets) {
    assertEquals(lockedTarget(operation), target, operation.action);
  }
});

Deno.test("lock rule: a locked block refuses its changes; a connector and a drop are let through", () => {
  const made = board();
  made.setLocked("s1", true, ANA);
  made.setLocked("f1", true, ANA);
  assertEquals(refusalOf(made, { action: "move", id: "s1", x: 0, y: 0 }), "locked_block");
  assertEquals(refusalOf(made, { action: "remove", id: "f1" }), "locked_block");
  assertEquals(refusalOf(made, { action: "connect", id: "c", from: "s1", to: "n1" }), null);
  assertEquals(
    refusalOf(made, {
      action: "add",
      block: { id: "d", kind: "note", x: 0, y: 0, w: 9, h: 9, parent: "f1" },
    }),
    null,
    "a new block may go into a locked frame",
  );
  assertEquals(refusalOf(made, { action: "parent", id: "n1", parent: "f1" }), null);
  // The frame's lock is its own: what it holds stays free.
  assertEquals(refusalOf(made, { action: "move", id: "f2", x: 9, y: 9 }), null);
  const refused = lockRefusal({ action: "remove", id: "s1" }, 2, ANA, new Map(), lookupOf(made));
  assertEquals(refused?.message, "Locked by Ana. Unlock block s1 to change it (edit 3)");
});

Deno.test("lock rule: a locked card moves only as far as its unlocked frame does", () => {
  const made = board();
  made.setLocked("s2", true, ANA);
  const frameMoves: BoardOperation[] = [
    { action: "move", id: "f1", x: 10, y: 10 },
    { action: "move", id: "f2", x: 110, y: 110 },
    { action: "move", id: "s2", x: 160, y: 160 },
  ];
  const [, , carried] = frameMoves;
  assert(carried !== undefined);
  assertEquals(refusalOf(made, carried, ANA, frameMoves), null, "nested frames carry it");
  const further = { action: "move", id: "s2", x: 300, y: 160 } as const;
  assertEquals(refusalOf(made, further, ANA, [...frameMoves.slice(0, 2), further]), "locked_block");
  // A locked frame carries nothing.
  made.setLocked("f2", true, ANA);
  assertEquals(
    refusalOf(made, carried, ANA, [{ action: "move", id: "f2", x: 110, y: 110 }, carried]),
    "locked_block",
  );
});

Deno.test("lock rule: a loop of frames in a hostile document still ends the walk", () => {
  const made = board();
  made.setLocked("s2", true, ANA);
  const looped: LockLookup = {
    lockOf: (id): BlockLock | undefined => made.lockOf(id),
    connectorLockOf: (id) => made.connectorLockOf(id),
    lockedLineOn: () => undefined,
    parentOf: (id) => id === "f1" ? "f2" : made.parentOf(id),
    placeOf: (id) => made.placeOf(id),
  };
  const move = { action: "move", id: "s2", x: 1, y: 1 } as const;
  const refused = lockRefusal(move, 0, ANA, new Map([["s2", move]]), looped);
  assertEquals(refused?.code, "locked_block");
});

Deno.test("lock rule: an agent may not unlock a person's lock, only an agent's", () => {
  const made = board();
  made.setLocked("s1", true, ANA);
  made.setLocked("n1", true, AGENT);
  const unlock = (id: string) => ({ action: "lock", id, locked: false }) as const;
  assertEquals(refusalOf(made, unlock("s1"), AGENT), "not_allowed");
  assertEquals(refusalOf(made, unlock("n1"), AGENT), null);
  assertEquals(refusalOf(made, unlock("s1"), ANA), null);
  assertEquals(refusalOf(made, { action: "lock", id: "s1", locked: true }, AGENT), null);
  // An agent unlocking a block nobody is named for, or none at all, is let through to the board.
  made.setLocked("s2", true, null);
  assertEquals(refusalOf(made, unlock("s2"), AGENT), null);
  assertEquals(refusalOf(made, unlock("gone"), AGENT), null);
});
