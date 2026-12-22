/**
 * @module
 * The context toolbar clears the selection's top connection dot by `space-4` on every kind
 * (#1794), the outset kinds included (ADR-0418): their selection line sits
 * `selection-offset-outset` outside the block and the canvas sets the dots `DOT_OFFSET` past that
 * line. The scene reports the selection as drawn, its line included, and the placement grows from
 * the canvas's own `DOT_OFFSET`, so the bar and the dots read one source. Each case finds the top
 * dot where the canvas puts it, places the bar over the reported rectangle and measures the gap.
 */
import { assert, assertEquals } from "@std/assert";
import { DOT_OFFSET, selectionScreenRect } from "@notorious/canvas";
import { SIZE } from "@notorious/ui";
import { placeToolbar } from "@notorious/app";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

/**
 * The outset kinds the composed page draws, read from their drawings.
 */
const OUTSET_KINDS: readonly string[] = PAGE_PLUGIN_PACKAGES.flatMap((plugin) =>
  (plugin.blockKinds ?? []).filter((part) => part.drawing.selectionOffset === "outset")
    .map((part) => part.kind)
);

/**
 * Where the top connection dot's center sits on screen above a block at `top`, as the canvas sets
 * it for a selection line `line` out (connectionDots.ts `dotsOf`).
 */
function topDotCenter(top: number, line: number): number {
  return top - DOT_OFFSET - line;
}

const BAR = { width: 300, height: 48 };
const VIEW = { width: 1_400, height: 900 };
const CLEAR = { chrome: [], neighbors: [], keepClear: null };

Deno.test("toolbar clears dots: the outset kinds are the sticky, the shape, the image, the drawing and the group", () => {
  // A group's selection box stands off its members since #2073.
  assertEquals([...OUTSET_KINDS].sort(), ["group", "image", "shape", "sticky", "stroke"]);
});

Deno.test("toolbar clears dots: on every outset kind the bar sits 16 above the top dot at its hover size", () => {
  const outset = SIZE["selection-offset-outset"];
  const hover = SIZE["connection-dot-hover-size"];
  for (const kind of OUTSET_KINDS) {
    for (const zoom of [0.5, 1, 2]) {
      const bounds = { x: 400, y: 300, w: 200, h: 160 };
      const camera = { x: 0, y: 0, zoom };
      const frame = selectionScreenRect(bounds, camera, null, outset);
      assert(frame !== null, kind);
      const placed = placeToolbar(frame, BAR, VIEW, CLEAR, null);
      assert(placed !== null && placed.side === "above", `${kind} at ${zoom}`);
      const dotOuterEdge = topDotCenter(bounds.y * zoom, outset) - hover / 2;
      assertEquals(dotOuterEdge - (placed.y + BAR.height), 16, `${kind} at ${zoom}`);
    }
  }
});

Deno.test("toolbar clears dots: a card's line is on its edge, and the bar still clears its dot by 16", () => {
  const bounds = { x: 400, y: 300, w: 200, h: 160 };
  const frame = selectionScreenRect(bounds, { x: 0, y: 0, zoom: 1 }, null, 0);
  assert(frame !== null);
  const placed = placeToolbar(frame, BAR, VIEW, CLEAR, null);
  assert(placed !== null);
  const dotOuterEdge = topDotCenter(300, 0) - SIZE["connection-dot-hover-size"] / 2;
  assertEquals(dotOuterEdge - (placed.y + BAR.height), 16);
});
