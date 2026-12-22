/**
 * @module
 * Tests of the stacking order (#187, ADR-0070): two bands, frames under every other item; keys
 * compared as plain text, ties broken by id; an empty key under every key; an inner frame above
 * the frame holding it whatever their keys, three deep and through loops; and ids that are
 * prototype words kept as ordinary ids.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  bandOf,
  CARD_BAND,
  compareStack,
  drawOrder,
  FRAME_BAND,
  type StackedBlock,
  StackOrder,
} from "../blocks.ts";

/**
 * A block for the draw order.
 */
function stacked(id: string, kind: string, z: string, parent: string | null = null): StackedBlock {
  return { id, kind, z, parent };
}

Deno.test("stack order: frames stack in the lower band, everything else in the upper", () => {
  assertEquals(bandOf("frame"), FRAME_BAND);
  assertEquals(bandOf("note"), CARD_BAND);
  assertEquals(bandOf("sticky"), CARD_BAND);
  // A kind this build does not know, or a prototype word, stacks with the cards.
  for (const kind of ["hologram", "__proto__", "constructor", "frаme", ""]) {
    assertEquals(bandOf(kind), CARD_BAND, kind);
  }
});

Deno.test("stack order: keys compare as text, ties by id, an empty key under every key", () => {
  const order = [
    { id: "b", item: "block", z: "V" },
    { id: "a", item: "block", z: "V" },
    { id: "a", item: "connector", z: "V" },
    { id: "z", item: "block", z: "" },
    { id: "m", item: "block", z: "0V" },
    { id: "n", item: "block", z: "W" },
  ] as const;
  const sorted = [...order].sort(compareStack).map((entry) => `${entry.item}:${entry.id}`);
  assertEquals(sorted, [
    "block:z",
    "block:m",
    "block:a",
    "connector:a",
    "block:b",
    "block:n",
  ]);
});

Deno.test("stack order: a sorted band keeps its top and bottom as items come and go", () => {
  const order = new StackOrder();
  assertEquals(order.top(CARD_BAND), undefined);
  order.put({ id: "a", item: "block", z: "V" }, CARD_BAND);
  order.put({ id: "b", item: "block", z: "W" }, CARD_BAND);
  order.put({ id: "f", item: "block", z: "z" }, FRAME_BAND);
  order.put({ id: "c", item: "connector", z: "U" }, CARD_BAND);
  assertEquals(order.top(CARD_BAND)?.id, "b");
  assertEquals(order.bottom(CARD_BAND)?.id, "c");
  assertEquals(order.top(FRAME_BAND)?.id, "f");
  // A new key moves an item; the same key again changes nothing.
  order.put({ id: "a", item: "block", z: "X" }, CARD_BAND);
  order.put({ id: "a", item: "block", z: "X" }, CARD_BAND);
  assertEquals(order.band(CARD_BAND).map((entry) => entry.id), ["c", "b", "a"]);
  assertEquals(order.locate("block", "a")?.entry.z, "X");
  order.remove("block", "a");
  order.remove("block", "never there");
  assertEquals(order.band(CARD_BAND).map((entry) => entry.id), ["c", "b"]);
  assertEquals(order.size, 3);
  order.clear();
  assertEquals(order.size, 0);
  assertEquals(order.locate("block", "b"), undefined);
});

Deno.test("stack order: items sharing a key are each found and removed by their own id", () => {
  const order = new StackOrder();
  for (const id of ["d", "a", "c", "b"]) order.put({ id, item: "block", z: "V" }, CARD_BAND);
  order.put({ id: "a", item: "connector", z: "V" }, CARD_BAND);
  order.remove("block", "c");
  order.remove("connector", "a");
  assertEquals(order.band(CARD_BAND).map((entry) => entry.id), ["a", "b", "d"]);
});

Deno.test("stack order: prototype words are ordinary ids", async () => {
  await expectPrototypeUntouched(() => {
    const order = new StackOrder();
    PROTOTYPE_WORDS.forEach((id, at) => order.put({ id, item: "block", z: `V${at + 1}` }, 1));
    assertEquals(order.size, PROTOTYPE_WORDS.length);
    assertEquals(order.band(CARD_BAND).map((entry) => entry.id), [...PROTOTYPE_WORDS]);
    for (const id of PROTOTYPE_WORDS) order.remove("block", id);
    assertEquals(order.size, 0);
  });
});

Deno.test("stack order: an inner frame draws above its outer one whatever their keys", () => {
  const order = drawOrder([
    stacked("card", "sticky", "0V"),
    stacked("outer", "frame", "z"),
    stacked("middle", "frame", "a", "outer"),
    stacked("inner", "frame", "0", "middle"),
    stacked("other", "frame", "y"),
    stacked("note", "note", "W", "inner"),
  ]);
  assertEquals(order, ["other", "outer", "middle", "inner", "card", "note"]);
});

Deno.test("stack order: frames on a loop of parents still draw, once each, by key", () => {
  const order = drawOrder([
    stacked("a", "frame", "W", "b"),
    stacked("b", "frame", "V", "a"),
    stacked("c", "frame", "X"),
    stacked("d", "frame", "U", "gone"),
  ]);
  assertEquals(order, ["d", "c", "b", "a"]);
  assertEquals(new Set(order).size, 4);
});

Deno.test("stack order: a frame chain thousands deep is ordered without running out of calls", () => {
  const blocks: StackedBlock[] = [];
  for (let depth = 0; depth < 5_000; depth++) {
    blocks.push(stacked(`f${depth}`, "frame", "V", depth === 0 ? null : `f${depth - 1}`));
  }
  const order = drawOrder(blocks.toReversed());
  assertEquals(order.length, 5_000);
  assert(order.every((id, at) => id === `f${at}`), "outer before inner, all the way down");
});
