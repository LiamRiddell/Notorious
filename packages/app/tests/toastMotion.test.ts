/**
 * The stack's glide (design specification §4.10.1, #1714): each toast that stays moves by the
 * distance it was pushed, a new toast and one that barely moved take no glide, and a top that is
 * not a number is skipped rather than drawn.
 */
import { assertEquals } from "@std/assert";
import { glideDeltas } from "../src/toastMotion.ts";

Deno.test("toast glide: the toasts that stay move by how far they were pushed", () => {
  // The middle of three leaves: the top one drops 64 into its place, the bottom one stays.
  const before = new Map([["a", 100], ["b", 164], ["c", 228]]);
  const after = new Map([["a", 164], ["c", 228]]);
  assertEquals([...glideDeltas(before, after)], [["a", -64]]);
});

Deno.test("toast glide: a new toast, a half pixel and a hostile top take none", () => {
  const before = new Map([["a", 100], ["b", Number.NaN]]);
  const after = new Map([["a", 100.4], ["b", 10], ["new", 50], ["c", Number.POSITIVE_INFINITY]]);
  assertEquals(glideDeltas(before, after).size, 0);
  assertEquals(glideDeltas(new Map(), new Map()).size, 0);
  assertEquals([...glideDeltas(new Map([["__proto__", 0]]), new Map([["__proto__", 8]]))], [[
    "__proto__",
    -8,
  ]]);
});
