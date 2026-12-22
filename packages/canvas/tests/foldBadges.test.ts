/**
 * @module
 * The count a folded block shows (#550, ADR-0139): its text for ordinary, boundary and hostile
 * counts, where it is drawn under the block at every zoom, which badge a press finds (the last
 * drawn on top, none at a point that is no number), and that drawing writes each count once.
 */
import { assert, assertEquals } from "@std/assert";
import type { Camera } from "../src/camera.ts";
import {
  drawFoldBadges,
  FOLD_BADGE_GAP,
  FOLD_BADGE_HEIGHT,
  foldBadgeAt,
  foldBadgeRect,
  foldBadgeText,
  MOST_SHOWN,
} from "../src/foldBadges.ts";

const HOME: Camera = { x: 0, y: 0, zoom: 1 };

Deno.test("fold badges: the count reads +N, capped, and + for a fold hiding nothing", () => {
  assertEquals(foldBadgeText(1), "+1");
  assertEquals(foldBadgeText(42), "+42");
  assertEquals(foldBadgeText(MOST_SHOWN), "+9999");
  assertEquals(foldBadgeText(MOST_SHOWN + 1), "+9999+");
  for (const count of [0, -1, -0, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    assertEquals(foldBadgeText(count), "+", String(count));
  }
});

Deno.test("fold badges: drawn centered under the block's bottom edge at every zoom", () => {
  const rect = { x: 100, y: 50, w: 200, h: 100 };
  const near = foldBadgeRect({ rect, count: 3 }, HOME);
  assertEquals(near.y, 150 + FOLD_BADGE_GAP);
  assertEquals(near.h, FOLD_BADGE_HEIGHT);
  assertEquals(near.x + near.w / 2, 200);
  // Zoomed out and panned, it stays under the block, the same size on screen.
  const far = foldBadgeRect({ rect, count: 3 }, { x: 100, y: 50, zoom: 0.25 });
  assertEquals([far.y, far.h, far.w], [25 + FOLD_BADGE_GAP, FOLD_BADGE_HEIGHT, near.w]);
  assertEquals(Math.abs(far.x + far.w / 2 - 25) <= 0.5, true);
  // A longer count is a wider badge.
  assert(foldBadgeRect({ rect, count: 1_000 }, HOME).w > near.w);
});

Deno.test("fold badges: a press finds the badge under it, the last drawn first", () => {
  const rect = { x: 0, y: 0, w: 200, h: 100 };
  const first = { id: "a", rect, count: 1 };
  const second = { id: "b", rect, count: 1 };
  const box = foldBadgeRect(first, HOME);
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  assertEquals(foldBadgeAt([first, second], middle, HOME)?.id, "b");
  assertEquals(foldBadgeAt([first], { x: box.x - 1, y: middle.y }, HOME), undefined);
  assertEquals(foldBadgeAt([], middle, HOME), undefined);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(foldBadgeAt([first], { x: bad, y: middle.y }, HOME), undefined);
    assertEquals(foldBadgeAt([first], { x: middle.x, y: bad }, HOME), undefined);
  }
});

Deno.test("fold badges: drawing writes each count once, and nothing for none", () => {
  const written: string[] = [];
  const context = {
    lineWidth: 0,
    font: "",
    textBaseline: "",
    textAlign: "",
    fillStyle: "",
    strokeStyle: "",
    beginPath() {},
    roundRect() {},
    fill() {},
    stroke() {},
    fillText(text: string) {
      written.push(text);
    },
  };
  const look = { fill: "#fff", edge: "#00f", ink: "#00f", font: "sans-serif" };
  const rect = { x: 0, y: 0, w: 200, h: 100 };
  const drawn = Reflect.construct(Object, []);
  Object.assign(drawn, context);
  Reflect.apply(drawFoldBadges, undefined, [drawn, [], look, HOME]);
  assertEquals(written, []);
  Reflect.apply(drawFoldBadges, undefined, [
    drawn,
    [{ rect, count: 2 }, { rect, count: 0 }],
    look,
    HOME,
  ]);
  assertEquals(written, ["+2", "+"]);
  // Script-shaped fonts are passed on as text, never run.
  Reflect.apply(drawFoldBadges, undefined, [drawn, [{ rect, count: 1 }], {
    ...look,
    font: "<script>alert(1)</script>",
  }, HOME]);
  assertEquals(written.at(-1), "+1");
});
