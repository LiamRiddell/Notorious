/**
 * The rail on a short window and its armed indicator (fiveStars 02): `nextFold` folds a tool's
 * worth for each pitch the tools island overflows and unfolds as room returns, never past what
 * can fold and never on a reading that is not a number; `foldedSlots` takes the lowest tools off
 * and never Select and Hand or More blocks; and `armedRule` writes the indicator's place only
 * from finite numbers, and nothing with no armed button.
 */
import { assertEquals } from "@std/assert";
import { armedRule } from "../src/railArmed.ts";
import { FALLBACK_PITCH, foldableCount, foldedSlots, nextFold } from "../src/railFold.ts";
import { MORE_PLACE, type RailSlot, SELECT_SLOT } from "../src/toolSlots.ts";

/**
 * A stand-in slot named `id`.
 */
function slot(id: string, place: number): RailSlot {
  return Object.freeze({
    id,
    place,
    tools: Object.freeze([]),
    keys: Object.freeze([]),
    variants: Object.freeze([]),
    face: () => ({ icon: "square", label: id, key: "" }),
    press: () => null,
  });
}

/**
 * Select and Hand, four tools and More blocks.
 */
const SLOTS: readonly RailSlot[] = [
  SELECT_SLOT,
  slot("a", 2),
  slot("b", 3),
  slot("c", 4),
  slot("d", 5),
  slot("more", MORE_PLACE),
];

Deno.test("rail fold: a tool folds for each pitch the island overflows, and comes back with room", () => {
  const reading = (overflow: number, room: number) => ({ overflow, room, pitch: 44 });
  assertEquals(nextFold(0, reading(0, 0), 4), 0, "it fits");
  assertEquals(nextFold(0, reading(1, 0), 4), 1, "one pixel over folds one tool");
  assertEquals(nextFold(0, reading(88, 0), 4), 2);
  assertEquals(nextFold(1, reading(45, 0), 4), 3, "more over folds more");
  assertEquals(nextFold(0, reading(10_000, 0), 4), 4, "never past what can fold");
  assertEquals(nextFold(3, reading(0, 44), 4), 2, "a pitch of room brings one back");
  assertEquals(nextFold(3, reading(0, 100), 4), 1);
  assertEquals(nextFold(3, reading(0, 43), 4), 3, "less than a pitch keeps it folded");
  assertEquals(nextFold(2, reading(0.4, 0), 4), 2, "half a pixel is rounding");
  assertEquals(nextFold(0, reading(0, 1000), 4), 0, "room with nothing folded changes nothing");
});

Deno.test("rail fold: readings that are not numbers, and hostile counts, change nothing", () => {
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(nextFold(2, { overflow: bad, room: 0, pitch: 44 }, 4), 2);
    assertEquals(nextFold(2, { overflow: 0, room: bad, pitch: 44 }, 4), 2);
    assertEquals(nextFold(2, { overflow: 50, room: 0, pitch: bad }, 4), 2);
  }
  assertEquals(nextFold(2, { overflow: 50, room: 0, pitch: 0 }, 4), 2, "no pitch, no fold");
  assertEquals(nextFold(2, { overflow: 50, room: 0, pitch: -44 }, 4), 2);
  assertEquals(nextFold(9, { overflow: 0, room: 0, pitch: 44 }, 4), 4, "held to what can fold");
  assertEquals(nextFold(-3, { overflow: 0, room: 0, pitch: 44 }, 4), 0);
  assertEquals(nextFold(1, { overflow: 50, room: 0, pitch: 44 }, Number.NaN), 0);
  assertEquals(FALLBACK_PITCH, 44, "The reference whiteboard's pitch");
});

Deno.test("rail fold: the lowest tools fold first, and Select and More blocks never do", () => {
  assertEquals(foldableCount(SLOTS), 4);
  const ids = (folded: number) => foldedSlots(SLOTS, folded).map((each) => each.id);
  assertEquals(ids(0), ["select", "a", "b", "c", "d", "more"]);
  assertEquals(ids(1), ["select", "a", "b", "c", "more"]);
  assertEquals(ids(3), ["select", "a", "more"]);
  assertEquals(ids(99), ["select", "more"], "at most every tool that can fold");
  for (const bad of [-1, Number.NaN, Infinity, 1.7]) {
    assert(ids(bad).includes("select"), String(bad));
  }
  assertEquals(ids(1.7), ids(1), "a part of a tool is no tool");
  assertEquals(foldedSlots([], 3), []);
});

Deno.test("armed indicator: the rule places it from finite numbers only", () => {
  assertEquals(
    armedRule({ top: 48.123, left: 4 }),
    "[data-tool-rail] { --nui-armed-top: 48.12px; --nui-armed-left: 4px; }",
  );
  assertEquals(armedRule(null), "", "nothing armed, no rule");
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(armedRule({ top: bad, left: 4 }), "");
    assertEquals(armedRule({ top: 4, left: bad }), "");
  }
});

/**
 * Fails with `message` unless `value` holds.
 */
function assert(value: boolean, message: string): void {
  assertEquals(value, true, message);
}
