/**
 * The room the zoom card and its minimap take at the canvas's bottom end corner (`footEndReach`),
 * which the chat's bar keeps left of: ordinary windows, the edges of what counts as the corner, and
 * readings that are not numbers.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { type CanvasInset, CanvasInsets, CORNER_ZONE, footEndReach } from "../src/canvasInsets.ts";

const VIEWPORT = { width: 672, height: 492 };

/**
 * The zoom card at the foot: 238 by 48, `chrome-inset` 8 in from the end and the foot.
 */
const ZOOM: CanvasInset = { rect: { x: 426, y: 436, w: 238, h: 48 }, edge: "none" };

Deno.test("foot end reach: the zoom card reaches its width and the inset in from the end", () => {
  assertEquals(footEndReach(VIEWPORT, [ZOOM]), 246);
});

Deno.test("foot end reach: the minimap over the card makes the card's part taller, not wider", () => {
  const tall: CanvasInset = { rect: { x: 426, y: 210, w: 238, h: 274 }, edge: "none" };
  assertEquals(footEndReach(VIEWPORT, [tall]), 246);
});

Deno.test("foot end reach: nothing at the corner reaches 0", () => {
  assertEquals(footEndReach(VIEWPORT, []), 0);
});

Deno.test("foot end reach: the widest part at the corner wins", () => {
  const wide: CanvasInset = { rect: { x: 400, y: 436, w: 264, h: 48 }, edge: "none" };
  assertEquals(footEndReach(VIEWPORT, [ZOOM, wide]), 272);
});

Deno.test("foot end reach: parts along an edge, up the canvas or at the start are not the corner", () => {
  const rail: CanvasInset = { rect: { x: 8, y: 100, w: 48, h: 380 }, edge: "left" };
  const chat: CanvasInset = { rect: { x: 400, y: 436, w: 260, h: 48 }, edge: "bottom" };
  const island: CanvasInset = { rect: { x: 8, y: 8, w: 251, h: 48 }, edge: "none" };
  const people: CanvasInset = { rect: { x: 600, y: 8, w: 64, h: 48 }, edge: "none" };
  const startOfFoot: CanvasInset = { rect: { x: 8, y: 436, w: 238, h: 48 }, edge: "none" };
  assertEquals(footEndReach(VIEWPORT, [rail, chat, island, people, startOfFoot]), 0);
});

Deno.test("foot end reach: the edge of the corner zone counts and one pixel more does not", () => {
  const foot = VIEWPORT.height;
  const at = (gap: number): CanvasInset => ({
    rect: { x: 426, y: foot - gap - 48, w: 238, h: 48 },
    edge: "none",
  });
  assertEquals(footEndReach(VIEWPORT, [at(CORNER_ZONE)]), 246);
  assertEquals(footEndReach(VIEWPORT, [at(CORNER_ZONE + 1)]), 0);
});

Deno.test("foot end reach: a part with no area or a hidden part is left out", () => {
  const hidden: CanvasInset = { rect: { x: 426, y: 484, w: 0, h: 0 }, edge: "none" };
  assertEquals(footEndReach(VIEWPORT, [hidden]), 0);
});

Deno.test("foot end reach: numbers that are not ordinary give 0 or stay finite, never NaN", () => {
  for (const value of NUMERIC_EDGES) {
    const part: CanvasInset = { rect: { x: value, y: value, w: value, h: value }, edge: "none" };
    for (const viewport of [VIEWPORT, { width: value, height: value }]) {
      const reach = footEndReach(viewport, [part, ZOOM]);
      assertEquals(Number.isFinite(reach) && reach >= 0, true, `${value}: ${reach}`);
    }
  }
});

Deno.test("foot end reach: a part registered under a prototype name is an ordinary part", () => {
  const insets = new CanvasInsets();
  insets.register("__proto__", ZOOM);
  assertEquals(footEndReach(VIEWPORT, insets.list()), 246);
  insets.register("__proto__", null);
  assertEquals(footEndReach(VIEWPORT, insets.list()), 0);
});
