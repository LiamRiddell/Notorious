import { assertEquals } from "@std/assert";
import { EnteredMemo, sharedGroup } from "../src/enteredMemo.ts";

/**
 * The parents of a small board: `a`, `b` and `e` in the group `g`.
 */
const PARENTS: Record<string, string | null> = { a: "g", b: "g", c: null, d: "h", e: "g" };
const parentOf = (id: string): string | null => PARENTS[id] ?? null;
const gathers = (id: string): boolean => id === "g";

Deno.test("entered memo: the same selection at the same version is worked out once", () => {
  const memo = new EnteredMemo();
  const selection = ["a", "b"];
  assertEquals(memo.read(selection, 1, parentOf, gathers), "g");
  assertEquals(memo.read(selection, 1, parentOf, gathers), "g");
  assertEquals(memo.worked, 1);
});

Deno.test("entered memo: a new version or a new array of the same ids works it out again", () => {
  const memo = new EnteredMemo();
  const selection = ["a"];
  assertEquals(memo.read(selection, 1, parentOf, gathers), "g");
  assertEquals(memo.read(selection, 2, parentOf, gathers), "g");
  assertEquals(memo.read([...selection], 2, parentOf, gathers), "g");
  assertEquals(memo.worked, 3);
});

Deno.test("entered memo: a null answer is kept like any other, and the board's change is seen", () => {
  const memo = new EnteredMemo();
  const selection = ["a", "c"];
  assertEquals(memo.read(selection, 1, parentOf, gathers), null);
  assertEquals(memo.read(selection, 1, () => "g", gathers), null);
  // The version moved (the block left the group): the answer is the new one.
  assertEquals(memo.read(selection, 2, () => "g", gathers), "g");
  assertEquals(memo.worked, 2);
});

Deno.test("entered memo: an empty selection and a hostile group name are answered as given", () => {
  const memo = new EnteredMemo();
  assertEquals(memo.read([], 0, parentOf, gathers), null);
  assertEquals(memo.read(["x"], 1, () => "__proto__", () => true), "__proto__");
});

Deno.test("shared group: the group all of a selection sits in, and null for every other case", () => {
  assertEquals(sharedGroup(["a", "b", "e"], parentOf, gathers), "g");
  // Different places, no group, a frame that does not gather, and nothing selected.
  assertEquals(sharedGroup(["a", "c"], parentOf, gathers), null);
  assertEquals(sharedGroup(["c"], parentOf, gathers), null);
  assertEquals(sharedGroup(["d"], parentOf, gathers), null);
  assertEquals(sharedGroup([], parentOf, gathers), null);
});

Deno.test("shared group: a selection of 10,000 blocks in no group is answered, ids named like inherited properties too", () => {
  const ids = Array.from({ length: 10_000 }, (_value, at) => `b${at}`);
  assertEquals(sharedGroup(ids, () => null, () => true), null);
  assertEquals(
    sharedGroup(["__proto__", "constructor"], () => "toString", (id) => id === "toString"),
    "toString",
  );
});

Deno.test("entered memo: leaving a group is a new selection, so the answer is worked out again", () => {
  const memo = new EnteredMemo();
  assertEquals(memo.read(["a", "b"], 1, parentOf, gathers), "g");
  // Escape leaves the group: the scene selects the group itself, a new array.
  assertEquals(memo.read(["g"], 1, parentOf, gathers), null);
  assertEquals(memo.worked, 2);
});

Deno.test("entered memo: a selected block deleted by another writer or a selection cleared is a new array", () => {
  const memo = new EnteredMemo();
  assertEquals(memo.read(["a", "c"], 1, parentOf, gathers), null);
  assertEquals(memo.read(["a"], 2, parentOf, gathers), "g");
  assertEquals(memo.read([], 2, parentOf, gathers), null);
});

Deno.test("entered memo: it relies on the version, so a parent that changes at the same version is not seen", () => {
  // This is the contract the scene keeps: every change of a block's parent bumps its version
  // first. The memo answers from what it kept while the version is the same, on purpose.
  const memo = new EnteredMemo();
  const selection = ["a"];
  assertEquals(memo.read(selection, 5, parentOf, gathers), "g");
  assertEquals(memo.read(selection, 5, () => null, gathers), "g");
  assertEquals(memo.read(selection, 6, () => null, gathers), null);
});
