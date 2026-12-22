/**
 * @module
 * Tests of the arrange rules (#187, #191, ADR-0070), over a plain board: bring to front and send
 * to back keep the items' order among themselves; forward and backward step past the next item
 * that overlaps, skipping one that does not; frames arrange among frames; items already in place
 * move nothing; and a hostile or impossible selection is refused by name.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ArrangeChange,
  arrangeMoves,
  type ArrangeTarget,
  CARD_BAND,
  compareStack,
  FRAME_BAND,
  keysBetween,
  MAX_ARRANGED,
  plainArrangeSource,
  type PlainStackItem,
  planArrange,
} from "../blocks.ts";

/**
 * A card of the upper band at `x`, 100 wide, with key `z`.
 */
function card(id: string, z: string, x = 0, y = 0): PlainStackItem {
  return { item: "block", id, band: CARD_BAND, z, rect: { x, y, w: 100, h: 100 } };
}

/**
 * A frame of the lower band.
 */
function frame(id: string, z: string, x = 0): PlainStackItem {
  return { item: "block", id, band: FRAME_BAND, z, rect: { x, y: 0, w: 400, h: 400 } };
}

/**
 * The order of `items` after the changes of an arrange, each band from the bottom.
 */
function orderAfter(
  items: readonly PlainStackItem[],
  changes: readonly ArrangeChange[],
): string[] {
  const keys = new Map(changes.map((change) => [`${change.item}:${change.id}`, change.z]));
  return items
    .map((item) => ({ ...item, z: keys.get(`${item.item}:${item.id}`) ?? item.z }))
    .sort((left, right) => left.band - right.band || compareStack(left, right))
    .map((item) => item.id);
}

/**
 * Arranges `blocks` on `items` and answers the new order, failing the test on a refusal.
 */
function arranged(
  items: readonly PlainStackItem[],
  blocks: readonly string[],
  to: ArrangeTarget,
): string[] {
  const planned = planArrange(plainArrangeSource(items), blocks, [], to);
  assert(planned.ok, planned.ok ? "" : planned.message);
  return orderAfter(items, planned.changes);
}

/**
 * Five overlapping cards a to e, keyed in that order.
 */
const FIVE = ["a", "b", "c", "d", "e"].map((id, at) => card(id, `${at + 1}V`));

Deno.test("arrange: front and back keep the items' order among themselves", () => {
  // a < c < e selected, b and d between: front gives b, d, a, c, e.
  assertEquals(arranged(FIVE, ["e", "a", "c"], "front"), ["b", "d", "a", "c", "e"]);
  assertEquals(arranged(FIVE, ["e", "a", "c"], "back"), ["a", "c", "e", "b", "d"]);
  assertEquals(arranged(FIVE, ["b"], "front"), ["a", "c", "d", "e", "b"]);
  assertEquals(arranged(FIVE, ["d"], "back"), ["d", "a", "b", "c", "e"]);
});

Deno.test("arrange: forward and backward step past the next item that overlaps", () => {
  // c sits apart from b; forward on a skips c, which does not overlap it, and goes above d.
  const items = [card("a", "1"), card("c", "2", 500), card("d", "3"), card("e", "4")];
  assertEquals(arranged(items, ["a"], "forward"), ["c", "d", "a", "e"]);
  assertEquals(arranged(items, ["e"], "backward"), ["a", "c", "e", "d"]);
  // Nothing overlapping above, or below: nothing moves.
  const apart = [card("a", "1"), card("b", "2", 500)];
  const source = plainArrangeSource(apart);
  assertEquals(planArrange(source, ["a"], [], "forward"), { ok: true, changes: [] });
  assertEquals(planArrange(source, ["b"], [], "backward"), { ok: true, changes: [] });
  assertEquals(arrangeMoves(source, ["a"], [], "forward"), false);
});

Deno.test("arrange: items already at the front or back move nothing", () => {
  const source = plainArrangeSource(FIVE);
  assertEquals(planArrange(source, ["d", "e"], [], "front"), { ok: true, changes: [] });
  assertEquals(planArrange(source, ["a", "b"], [], "back"), { ok: true, changes: [] });
  assertEquals(arrangeMoves(source, ["e"], [], "front"), false);
  assertEquals(arrangeMoves(source, ["d"], [], "front"), true);
  // Every item of a band selected has nowhere to go.
  assertEquals(arrangeMoves(source, ["a", "b", "c", "d", "e"], [], "forward"), false);
});

Deno.test("arrange: a frame stacks among frames, under every card", () => {
  const items = [frame("f1", "a"), frame("f2", "b"), card("s1", "0V"), card("s2", "1V")];
  // To the front, a frame goes above the other frame and stays under both cards.
  assertEquals(arranged(items, ["f1"], "front"), ["f2", "f1", "s1", "s2"]);
  // A mixed selection arranges each band on its own.
  assertEquals(arranged(items, ["f1", "s1"], "front"), ["f2", "f1", "s2", "s1"]);
  assertEquals(arranged(items, ["f2", "s2"], "back"), ["f2", "f1", "s2", "s1"]);
});

Deno.test("arrange: connectors arrange alone, never leaving the upper band", () => {
  const items: PlainStackItem[] = [
    frame("f1", "z"),
    card("s1", "1"),
    { item: "connector", id: "c1", band: CARD_BAND, z: "2", rect: { x: 0, y: 50, w: 600, h: 0 } },
    card("s2", "3"),
  ];
  const planned = planArrange(plainArrangeSource(items), [], ["c1"], "back");
  assert(planned.ok);
  assertEquals(orderAfter(items, planned.changes), ["f1", "c1", "s1", "s2"]);
  // A level line crossing a card counts as over it.
  const forward = planArrange(plainArrangeSource(items), [], ["c1"], "forward");
  assert(forward.ok);
  assertEquals(orderAfter(items, forward.changes), ["f1", "s1", "s2", "c1"]);
});

Deno.test("arrange: the changes name each key before and after, so an undo restores them", () => {
  const planned = planArrange(plainArrangeSource(FIVE), ["a"], [], "front");
  assert(planned.ok);
  assertEquals(planned.changes.map((change) => [change.id, change.before]), [["a", "1V"]]);
  assert(present(planned.changes[0]).z > "5V");
});

Deno.test("arrange: 5,000 items to the front are one run of short keys", () => {
  const keys = present(keysBetween(null, null, 6_000));
  const items = keys.map((z, at) => card(`b${at}`, z));
  const chosen = items.slice(0, 5_000).map((item) => item.id);
  const planned = planArrange(plainArrangeSource(items), chosen, [], "front");
  assert(planned.ok);
  assertEquals(planned.changes.length, 5_000);
  assert(planned.changes.every((change) => change.z.length <= 6), "short keys");
  const order = orderAfter(items, planned.changes);
  assertEquals(order.slice(-5_000), chosen, "their order kept above the rest");
});

Deno.test("arrange: missing, empty and oversized selections are refused by name", async () => {
  const source = plainArrangeSource(FIVE);
  const missing = planArrange(source, ["a", "gone"], [], "front");
  assertEquals(missing.ok ? "" : missing.code, "missing");
  const empty = planArrange(source, [], [], "front");
  assertEquals(empty.ok ? "" : empty.code, "invalid");
  const many = Array.from({ length: MAX_ARRANGED + 1 }, (_, at) => `b${at}`);
  const large = planArrange(source, many, [], "front");
  assertEquals(large.ok ? "" : large.code, "too_large");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const refused = planArrange(source, [word], [word], "back");
      assertEquals(refused.ok ? "" : refused.code, "missing", word);
    }
  });
});
