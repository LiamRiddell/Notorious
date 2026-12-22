/**
 * Applying a board's lock changes to the table a client keeps (#458): the `locks` message
 * carries only the locks taken or replaced and the blocks released since the last batch, and
 * `applyLockChanges` turns the table a client had into the one the server has.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  applyLockChanges,
  type LockDetails,
  type LocksMessage,
  readServerMessage,
} from "../module.ts";

/**
 * A lock on `block` held by the writer called `name`.
 */
function lock(block: string, name = "Agent 1", expires: number | null = 30_000): LockDetails {
  return { block, kind: "held", holder: { kind: "agent", name, session: "s2" }, expires };
}

/**
 * The blocks a table locks, in its order.
 */
function blocksOf(locks: readonly LockDetails[]): string[] {
  return locks.map((entry) => entry.block);
}

Deno.test("lock changes: a set adds or replaces, a release removes, the table stays sorted", () => {
  const table = [lock("b"), lock("d")];
  const next = applyLockChanges(table, {
    set: [lock("c"), lock("a"), lock("d", "Sam")],
    released: ["b"],
  });
  assertEquals(blocksOf(next), ["a", "c", "d"]);
  assertEquals(next[2]?.holder.name, "Sam", "the newer lock on d replaced the older");
  // The table given is left as it was, so a reader holding it sees no change under it.
  assertEquals(blocksOf(table), ["b", "d"]);
});

Deno.test("lock changes: boundary: nothing changed, everything released, an empty table", () => {
  const table = [lock("a"), lock("b")];
  assertEquals(applyLockChanges(table, { set: [], released: [] }), table);
  assertEquals(applyLockChanges(table, { set: [], released: ["a", "b"] }), []);
  assertEquals(applyLockChanges([], { set: [], released: [] }), []);
  assertEquals(blocksOf(applyLockChanges([], { set: [lock("z")], released: [] })), ["z"]);
});

Deno.test("lock changes: a release for a block never locked, or a repeated block, changes nothing more", () => {
  const table = [lock("a")];
  assertEquals(applyLockChanges(table, { set: [], released: ["missing", "missing"] }), table);
  const repeated = applyLockChanges(table, { set: [lock("b"), lock("b", "Sam")], released: [] });
  assertEquals(blocksOf(repeated), ["a", "b"]);
  assertEquals(repeated[1]?.holder.name, "Sam", "the last lock for a block is the one kept");
  // The server never sends a block in both lists; if it did, the set is what stays.
  assertEquals(blocksOf(applyLockChanges([], { set: [lock("c")], released: ["c"] })), ["c"]);
});

Deno.test("lock changes: a change of ten thousand locks applies at once", () => {
  const many = Array.from(
    { length: 10_000 },
    (_, index) => lock(`b${String(index).padStart(5, "0")}`),
  );
  const started = performance.now();
  const table = applyLockChanges([], { set: many, released: [] });
  const emptied = applyLockChanges(table, { set: [], released: many.map((entry) => entry.block) });
  assertEquals(table.length, 10_000);
  assertEquals(emptied, []);
  // Generous for a slow machine; the point is that it is not quadratic.
  assertFasterThan(performance.now() - started, 500, "the time limit");
});

Deno.test("lock changes: hostile: block ids named like inherited properties are ordinary blocks", async () => {
  await expectPrototypeUntouched(() => {
    const table = applyLockChanges([], {
      set: PROTOTYPE_WORDS.map((word) => lock(word)),
      released: [],
    });
    assertEquals(table.length, new Set(PROTOTYPE_WORDS).size);
    const released = applyLockChanges(table, { set: [], released: [...PROTOTYPE_WORDS] });
    assertEquals(released, []);
  });
});

Deno.test("lock changes: the message is read as sent, and the old whole-table shape is refused", () => {
  const board = "01JB8Q00000000000000000BRD";
  const changes: LocksMessage = { type: "locks", board, set: [lock("a")], released: ["b"] };
  assertEquals(readServerMessage(changes), { ok: true, value: changes });
  const whole = readServerMessage({ type: "locks", board, locks: [lock("a")] });
  assertEquals(whole.ok, false);
  const wrongRelease = readServerMessage({ type: "locks", board, set: [], released: [7] });
  assertEquals(wrongRelease.ok, false);
});
