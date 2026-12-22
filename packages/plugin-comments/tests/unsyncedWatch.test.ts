/**
 * @module
 * Watching which comment messages no other device holds yet (`UnsyncedWatch`, #943, ADR-0229).
 * Ordinary: a check tells the comments what is waiting and asks again while any is. Boundary:
 * a burst of calls asks once; no other device means nothing waits; the same answer tells
 * nobody twice. Hostile: a core that fails keeps the label as it was; a closed watch is quiet;
 * an answer of a million names is cut.
 */
import "#plugin-words";
import { assertEquals } from "@std/assert";
import { MAX_WATCHED, sameSet, UnsyncedWatch } from "../src/unsyncedWatch.ts";
import { BridgeError } from "@notorious/app/plugin";

const FAST = { settleMs: 1, recheckMs: 5 };

Deno.test("unsynced watch: a check tells what waits and asks again until it clears", async () => {
  const answers = [["t/a", "t/b"], ["t/b"], []];
  const told: string[][] = [];
  let asked = 0;
  const watch = new UnsyncedWatch(
    () => Promise.resolve({ others: 1, unsynced: answers[Math.min(asked++, 2)] ?? [] }),
    (set) => told.push([...set].sort()),
    FAST,
  );
  watch.check();
  await watch.idle();
  assertEquals(told, [["t/a", "t/b"], ["t/b"], []]);
  assertEquals(asked, 3);
});

Deno.test("unsynced watch: boundary: calls in a burst ask once, and no other device waits for nothing", async () => {
  let asked = 0;
  const told: number[] = [];
  const watch = new UnsyncedWatch(
    () => {
      asked += 1;
      return Promise.resolve({ others: 0, unsynced: ["t/a"] });
    },
    (set) => told.push(set.size),
    FAST,
  );
  for (let call = 0; call < 50; call += 1) watch.check();
  await watch.idle();
  assertEquals(asked, 1);
  assertEquals(told, [], "an empty answer to an empty label tells nobody");
});

Deno.test("unsynced watch: hostile: a failing core keeps the label; a closed watch is quiet", async () => {
  let fail = false;
  let asked = 0;
  const told: number[] = [];
  const watch = new UnsyncedWatch(
    () => {
      asked += 1;
      return fail
        ? Promise.reject(new BridgeError("down"))
        : Promise.resolve({ others: 2, unsynced: ["t/a"] });
    },
    (set) => told.push(set.size),
    FAST,
  );
  watch.check();
  while (asked < 1) await new Promise((resolve) => setTimeout(resolve, 1));
  fail = true;
  while (asked < 3) await new Promise((resolve) => setTimeout(resolve, 1));
  assertEquals(told, [1], "the failures changed nothing");
  watch.close();
  const before = asked;
  watch.check();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assertEquals(asked <= before + 1, true);
});

Deno.test("unsynced watch: hostile: an answer far past the limit is cut", async () => {
  const told: number[] = [];
  const names = Array.from({ length: MAX_WATCHED + 500 }, (_, index) => `t/${index}`);
  const watch = new UnsyncedWatch(
    () => Promise.resolve({ others: 1, unsynced: names }),
    (set) => told.push(set.size),
    { settleMs: 1, recheckMs: 10_000 },
  );
  watch.check();
  while (told.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  watch.close();
  assertEquals(told, [MAX_WATCHED]);
});

Deno.test("same set: members, not order or identity", () => {
  assertEquals(sameSet(new Set(["a", "b"]), new Set(["b", "a"])), true);
  assertEquals(sameSet(new Set(["a"]), new Set(["b"])), false);
  assertEquals(sameSet(new Set(), new Set(["a"])), false);
});
