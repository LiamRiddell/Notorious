/**
 * @module
 * Where a line's glyphs sit inside its line (#1419): the drop that puts a renderer's origin where
 * the page's `line-height` puts the font's box, from a 2D canvas's em box top and from Pixi's
 * texture top alike, the em box standing in where nothing was measured, and hostile measures and
 * sizes answered with a number, never a throw.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { exportTitleTop, fontBoxOf, glyphDrop, pixiFontBox } from "../src/lineBox.ts";

/**
 * A font's ascent and descent as shares of its size, about the Inter the kit draws in.
 */
const ASCENT = 0.96875;
const DESCENT = 0.2421875;

/**
 * Where the page puts a line's baseline below its top: the font's box centered in the line, its
 * ascent down from the box's top.
 */
function pageBaseline(lineHeight: number, size: number): number {
  return (lineHeight - (ASCENT + DESCENT) * size) / 2 + ASCENT * size;
}

Deno.test("line box: a 2D canvas drawing from its em box top lands on the page's baseline", () => {
  for (const size of [11, 14, 45, 96]) {
    const lineHeight = size * 1.4;
    // The canvas's "top" is the em box's top, 0.8 of the size above the baseline here.
    const emTop = 0.8 * size;
    const box = { above: ASCENT * size - emTop, below: emTop + DESCENT * size };
    const drop = glyphDrop(lineHeight, size, box);
    assertAlmostEquals(drop + emTop, pageBaseline(lineHeight, size), 1e-9, `${size}`);
  }
});

Deno.test("line box: Pixi drawing from its texture top lands on the page's baseline", () => {
  const size = 45;
  const lineHeight = size * 1.4;
  // Pixi's baseline sits its ink ascent below the texture's top.
  const ink = 0.93 * size;
  const box = { above: ASCENT * size - ink, below: ink + DESCENT * size };
  assertAlmostEquals(glyphDrop(lineHeight, size, box) + ink, pageBaseline(lineHeight, size), 1e-9);
});

Deno.test("line box: a sticky's 45 unit line drops its glyphs as far as the issue measured", () => {
  // The picture drew them from the line's top, about 12 units above the card at 45 (#1419).
  const size = 45;
  const emTop = 0.8 * size;
  const box = { above: ASCENT * size - emTop, below: emTop + DESCENT * size };
  const drop = glyphDrop(size * 1.4, size, box);
  assert(drop > 11 && drop < 13, `${drop}`);
});

Deno.test("line box: with nothing measured, the em box is centered in the line", () => {
  assertEquals(glyphDrop(20, 10, null), 5);
  assertEquals(glyphDrop(14, 14, null), 0);
  // A font box of no height, or one past the numbers, is no measure.
  assertEquals(glyphDrop(20, 10, { above: 0, below: 0 }), 5);
  assertEquals(glyphDrop(20, 10, { above: Number.POSITIVE_INFINITY, below: 1 }), 5);
  assertEquals(glyphDrop(20, 10, { above: Number.NaN, below: 4 }), 5);
  assertEquals(glyphDrop(20, 10, { above: -3, below: 2 }), 5);
});

Deno.test("line box: a font box taller than its line is centered on it, as the page does", () => {
  // Negative leading: the box overhangs the line by the same amount above and below.
  assertEquals(glyphDrop(10, 10, { above: 2, below: 12 }), 0);
  assertEquals(glyphDrop(10, 20, null), -5);
});

Deno.test("line box: a line height or size that is no number drops nothing past it", () => {
  for (const edge of NUMERIC_EDGES) {
    const drop = glyphDrop(edge, 14, { above: 2, below: 15 });
    assert(Number.isFinite(drop), `${edge}`);
    if (!(Number.isFinite(edge) && edge > 0)) assertEquals(drop, 0, `${edge}`);
    const unsized = glyphDrop(20, edge, null);
    assert(Number.isFinite(unsized), `${edge}`);
    if (!(Number.isFinite(edge) && edge > 0)) assertEquals(unsized, 0, `${edge}`);
  }
});

Deno.test("line box: a 2D canvas's measures are read only when both are numbers", () => {
  assertEquals(fontBoxOf({ fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 50 }), {
    above: 8,
    below: 50,
  });
  assertEquals(fontBoxOf({}), null);
  assertEquals(fontBoxOf({ fontBoundingBoxAscent: 8 }), null);
  assertEquals(fontBoxOf({ fontBoundingBoxDescent: 8 }), null);
  assertEquals(fontBoxOf({ fontBoundingBoxAscent: Number.NaN, fontBoundingBoxDescent: 2 }), null);
  assertEquals(
    fontBoxOf({ fontBoundingBoxAscent: 1, fontBoundingBoxDescent: Number.NEGATIVE_INFINITY }),
    null,
  );
});

Deno.test("line box: with no canvas to measure Pixi's font, there is no box, whatever its name", () => {
  // Deno has no 2D canvas, so the em box stands in on the sprite.
  assertEquals(pixiFontBox("system-ui, sans-serif", 14), null);
  for (const family of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    assertEquals(pixiFontBox(family, 14), null, family);
  }
  for (const size of NUMERIC_EDGES) assertEquals(pixiFontBox("system-ui", size), null, `${size}`);
  // Asked again, it answers the same, from what it kept.
  assertEquals(pixiFontBox("system-ui, sans-serif", 14), null);
});

Deno.test("export title top: the font box starts where the board's does, by exact values", () => {
  // Pixi's texture top lies 2.5 over its font box; the export's font box lies 1.5 over its em box.
  const pixi = { above: 2.5, below: 12 };
  const exported = { above: 1.5, below: 12 };
  assertEquals(exportTitleTop(61, pixi, exported), 60);
  assertEquals(exportTitleTop(14, pixi, exported), 13);
  assertEquals(exportTitleTop(0, pixi, pixi), 0);
  // The export's font box top is its top less its `above`: equal to the board's.
  assertEquals(exportTitleTop(61, pixi, exported) - exported.above, 61 - pixi.above);
});

Deno.test("export title top: an unmeasured box leaves the top alone", () => {
  assertEquals(exportTitleTop(61, null, { above: 2, below: 3 }), 61);
  assertEquals(exportTitleTop(61, { above: 2, below: 3 }, null), 61);
  assertEquals(exportTitleTop(61, null, null), 61);
});

Deno.test("export title top: a top or box that is no number, negative or huge answers a finite number", () => {
  const box = { above: 2, below: 3 };
  for (const top of [Number.NaN, Infinity, -Infinity, -40, 1e300, -1e300, Number.MAX_VALUE]) {
    assert(Number.isFinite(exportTitleTop(top, box, { above: 1, below: 3 })), `${top}`);
  }
  for (const above of [Number.NaN, Infinity, -Infinity, 1e300, -4]) {
    assert(
      Number.isFinite(exportTitleTop(61, { above, below: 3 }, { above, below: 3 })),
      `${above}`,
    );
  }
  assertEquals(exportTitleTop(Number.NaN, box, box), 0);
  assertEquals(exportTitleTop(-40, box, { above: 1, below: 3 }), -41);
});
