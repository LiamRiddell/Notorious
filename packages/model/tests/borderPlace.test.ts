/**
 * @module
 * Tests of where a block's border runs (#216): half its width inside the block's edge, never past
 * a quarter of its smaller side; a shape's along its outline shrunk by the width; and a hostile
 * width or side places no border at all.
 */
import { assertEquals } from "@std/assert";
import { borderInset, borderOutline } from "../blocks.ts";

Deno.test("border place: half the width in, never past a quarter of the smaller side", () => {
  assertEquals(borderInset(4, 200, 120), 2);
  assertEquals(borderInset(1, 200, 120), 0.5);
  assertEquals(borderInset(24, 40, 20), 5, "a small block: a quarter of its smaller side");
  for (const width of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(borderInset(width, 200, 120), 0, `${width}`);
  }
  assertEquals(borderInset(4, Number.NaN, 120), 0);
});

Deno.test("border place: a shape's border runs along its outline inset by half the width", () => {
  const shown = { kind: "shape", w: 200, style: { shape: "rectangle" } };
  const plain = borderOutline(shown, 100, 0);
  const inset = borderOutline(shown, 100, 8);
  const xs = (edge: typeof plain) => edge.outline.polygon.map((point) => point.x + edge.inset);
  assertEquals([Math.min(...xs(plain)), Math.max(...xs(plain))], [0, 200]);
  assertEquals([Math.min(...xs(inset)), Math.max(...xs(inset))], [4, 196]);
  // A hostile width reads as none: the outline itself.
  assertEquals(borderOutline(shown, 100, Number.NaN), plain);
});

Deno.test("border place: any kind but a shape runs along its rectangle", () => {
  const edge = borderOutline({ kind: "note", w: 300, style: { shape: "star" } }, 200, 24);
  assertEquals(edge.inset, 12);
  assertEquals(edge.outline.polygon.length, 4);
  // A side that is no number places no border and draws the smallest outline there is.
  assertEquals(borderOutline({ kind: "note", w: Number.NaN }, 200, 4).inset, 0);
});
