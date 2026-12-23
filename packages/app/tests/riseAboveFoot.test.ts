/**
 * @module
 * How far a panel on the canvas's foot rises to clear the chat's ask bar (canvasInsets.ts, #4001):
 * the distance from the foot to a short part's top, nothing for a tall column, a part away from the
 * foot or one that cannot be measured, and `CanvasInsets.get` reading a part by its id.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type CanvasInset, CanvasInsets, riseAboveFoot } from "../src/canvasInsets.ts";

const BAR: CanvasInset = { rect: { x: 300, y: 700, w: 520, h: 56 }, edge: "bottom" };

Deno.test("riseAboveFoot: a short part on the foot is cleared from the foot to its top", () => {
  assertEquals(riseAboveFoot(764, BAR), 64);
});

Deno.test("riseAboveFoot: no part, a tall column, a part off the foot or an unusable one is no rise", () => {
  assertEquals(riseAboveFoot(764, undefined), 0);
  const column: CanvasInset = { rect: { x: 900, y: 0, w: 360, h: 764 }, edge: "bottom" };
  assertEquals(riseAboveFoot(764, column), 0);
  const high: CanvasInset = { rect: { x: 300, y: 100, w: 520, h: 56 }, edge: "bottom" };
  assertEquals(riseAboveFoot(764, high), 0);
  const broken: CanvasInset = { rect: { x: 0, y: Number.NaN, w: 5, h: 5 }, edge: "bottom" };
  assertEquals(riseAboveFoot(764, broken), 0);
  assertEquals(riseAboveFoot(Number.NaN, BAR), 0);
  assertEquals(riseAboveFoot(Number.POSITIVE_INFINITY, BAR), 0);
});

Deno.test("CanvasInsets.get: a part by its id, the same object until it changes, none for other names", () => {
  const insets = new CanvasInsets();
  insets.register("chat", BAR);
  const first = insets.get("chat");
  assertEquals(first?.rect.y, 700);
  insets.register("chat", { ...BAR });
  assertEquals(insets.get("chat"), first);
  insets.register("chat", null);
  assertEquals(insets.get("chat"), undefined);
  for (const word of PROTOTYPE_WORDS) assertEquals(insets.get(word), undefined, word);
});
