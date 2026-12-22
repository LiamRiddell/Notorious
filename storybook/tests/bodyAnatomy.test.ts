/**
 * @module
 * Tests for the body anatomy of the 35% swap (../harness/bodyAnatomy.ts, #1838): a title's place is
 * read from the drawing and from the card in board units, the differences past a tolerance are
 * named, and a color is read from what the page computed.
 */
import { assert, assertEquals } from "@std/assert";
import {
  anatomyDifferences,
  cardAnatomy,
  channelDistance,
  computedShadowLayers,
  drawingAnatomy,
  fittedAnatomy,
  rgbOf,
  shadowDifferences,
  shadowOpacityAt,
} from "../harness/bodyAnatomy.ts";

Deno.test("body anatomy: a drawing's title is read in board units, a centered one from the middle", () => {
  assertEquals(drawingAnatomy({ x: 29, y: 61, fontSize: 18 }, "left", 320), {
    across: 29,
    top: 61,
    size: 18,
  });
  assertEquals(drawingAnatomy({ x: 160, y: 164, fontSize: 13 }, "center", 320).across, 0);
  assertEquals(drawingAnatomy({ x: 29, y: 61, fontSize: 18 }, "right", 320).across, 29);
});

Deno.test("body anatomy: a centered title whose x is off the middle is off by that much", () => {
  const centered = drawingAnatomy({ x: 130, y: 164, fontSize: 13 }, "center", 320);
  assertEquals(centered.across, -30);
  const card = { left: 100, top: 50, width: 115.2, height: 80 };
  const shown = cardAnatomy(
    card,
    { left: 130, top: 109.04, width: 55.2, height: 8 },
    0.36,
    13,
    "center",
  );
  assertEquals(anatomyDifferences(centered, shown).length, 1);
});

Deno.test("body anatomy: the texture's top is taken off a title's top, so a font with room above is read right", () => {
  // Pixi's texture lies 3 units above its font box's top here: the box starts at 94, not 97.
  const read = drawingAnatomy({ x: 160, y: 97, fontSize: 13 }, "center", 320, 3);
  assertEquals(read.top, 94);
  const card = { left: 0, top: 0, width: 115.2, height: 80 };
  const shown = cardAnatomy(
    card,
    { left: 30, top: 94 * 0.36, width: 55.2, height: 8 },
    0.36,
    13,
    "center",
  );
  assertEquals(anatomyDifferences(read, shown), []);
  // Left out, the same drawing is 3 units low and the difference is named.
  const unread = drawingAnatomy({ x: 160, y: 97, fontSize: 13 }, "center", 320);
  assertEquals(anatomyDifferences(unread, shown).length, 1);
});

Deno.test("body anatomy: a card's title in pixels becomes board units by the zoom", () => {
  // A card 115.2 px wide at 0.36 is 320 board units; each text box is placed so it lands 29 board
  // units in from its side (10.44 px) and 61 down (21.96 px).
  const card = { left: 100, top: 50, width: 115.2, height: 80 };
  const left = cardAnatomy(
    card,
    { left: 110.44, top: 71.96, width: 40, height: 8 },
    0.36,
    18,
    "left",
  );
  assertEquals(Math.round(left.across * 100) / 100, 29);
  assertEquals(Math.round(left.top * 100) / 100, 61);
  const right = cardAnatomy(
    card,
    { left: 149.76, top: 70, width: 55, height: 8 },
    0.36,
    18,
    "right",
  );
  assertEquals(Math.round(right.across * 100) / 100, 29);
  const centered = cardAnatomy(
    card,
    { left: 130, top: 70, width: 55.2, height: 8 },
    0.36,
    13,
    "center",
  );
  assertEquals(centered.across, 0);
});

Deno.test("body anatomy: the differences past the tolerance are named with both numbers", () => {
  const one = { across: 29, top: 61, size: 18 };
  assertEquals(anatomyDifferences(one, { across: 29.9, top: 60.2, size: 18 }), []);
  assertEquals(anatomyDifferences(one, { across: 28, top: 61, size: 20 }), [
    "size is 18 at 34% and 20 at 36%",
  ]);
  assertEquals(anatomyDifferences(one, { across: 31, top: 61, size: 18 }, 1).length, 1);
  assertEquals(anatomyDifferences(one, { across: 31, top: 61, size: 18 }, 2.5), []);
});

Deno.test("body anatomy: a number that is not finite never holds", () => {
  const one = { across: 29, top: 61, size: 18 };
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(anatomyDifferences(one, { ...one, top: bad }).length, 1);
    assertEquals(anatomyDifferences({ ...one, across: bad }, one).length, 1);
  }
});

Deno.test("body anatomy: a computed color is read, anything else is none", () => {
  assertEquals(rgbOf("rgb(230, 240, 253)"), [230, 240, 253]);
  assertEquals(rgbOf("rgba(1, 2, 3, 0.5)"), [1, 2, 3]);
  for (const bad of ["", "red", "#fff", "rgb(999, 0, 0)", "var(--x)", "rgb(a,b,c)", "rgb(1,2)"]) {
    assertEquals(rgbOf(bad), null);
  }
});

Deno.test("body anatomy: the distance of two colors is the widest channel, infinite for no color", () => {
  assertEquals(channelDistance([230, 240, 253], [231, 238, 253, 255]), 2);
  assertEquals(channelDistance(null, [1, 2, 3]), Infinity);
  assertEquals(channelDistance([1, 2, 3], null), Infinity);
  assertEquals(channelDistance([1, 2, 3], [1, 2]), Infinity);
});

const STICKY_PLACE = { top: 56, lineHeight: 88, left: 0, width: 220, inset: 24 };

Deno.test("body anatomy: a fitted body's first line sits half its leading under the line's top", () => {
  const box = { above: 58, below: 21 };
  const centered = fittedAnatomy(STICKY_PLACE, "center", 220, { size: 64, box });
  // The font box is 79 tall in a line 88 tall: it starts 4.5 under the line's top.
  assertEquals(centered, { across: 0, top: 60.5, size: 64 });
  assertEquals(fittedAnatomy(STICKY_PLACE, "left", 220, { size: 64, box }).across, 24);
  assertEquals(fittedAnatomy(STICKY_PLACE, "right", 220, { size: 64, box }).across, 24);
  // A shape's text box is inside the block: a centered line is read from the block's middle.
  const shape = { top: 10, lineHeight: 20, left: 30, width: 180, inset: 8 };
  assertEquals(fittedAnatomy(shape, "center", 240, { size: 14, box: null }).across, 0);
  assertEquals(fittedAnatomy(shape, "left", 240, { size: 14, box: null }).across, 38);
  // With no font box measured the em box stands in for it.
  assertEquals(fittedAnatomy(shape, "left", 240, { size: 14, box: null }).top, 13);
});

Deno.test("body anatomy: a fitted line a unit off its card's line is named", () => {
  const drawn = fittedAnatomy(STICKY_PLACE, "center", 220, {
    size: 64,
    box: { above: 58, below: 21 },
  });
  const card = { left: 0, top: 0, width: 79.2, height: 72 };
  // The card's first line, 60.5 units down at 0.36, centered and 64 units tall.
  const held = cardAnatomy(
    card,
    { left: 20, top: 60.5 * 0.36, width: 39.2, height: 28 },
    0.36,
    64,
    "center",
  );
  assertEquals(anatomyDifferences(drawn, held), []);
  const low = cardAnatomy(
    card,
    { left: 20, top: 62 * 0.36, width: 39.2, height: 28 },
    0.36,
    64,
    "center",
  );
  assertEquals(anatomyDifferences(drawn, low).length, 1);
});

Deno.test("body anatomy: a computed box-shadow is read into its layers, in board units", () => {
  assertEquals(computedShadowLayers("rgba(30, 28, 20, 0.16) 0px 4px 11px 0px"), [
    { x: 0, y: 4, blur: 11, spread: 0, color: 0x1e1c14, alpha: 0.16 },
  ]);
  const two = computedShadowLayers(
    "rgb(0, 0, 0) 0px 1px 2px 0px, rgba(10, 20, 30, 0.5) 0px 8px 20px -6px",
  );
  assertEquals(two.length, 2);
  assertEquals(two[0]?.alpha, 1);
  assertEquals(two[1]?.spread, -6);
  assertEquals(computedShadowLayers("none"), []);
});

Deno.test("body anatomy: a computed box-shadow that is hostile, inset or oversized reads as none", () => {
  for (
    const hostile of [
      "",
      "inset rgba(0, 0, 0, 0.5) 0px 0px 0px 1px",
      "rgba(0, 0, 0, 0.5) inset 0px 0px 0px 1px",
      "rgba(0, 0, 0, 0.5) 0px 4px url(javascript:alert(1))",
      "rgba(0, 0, 0, 0.5) NaNpx 4px",
      "rgba(0, 0, 0, 0.5) 0px",
      "rgba(0, 0, 0, 0.5) 0 1 2 3 4",
      "__proto__",
      "<script>alert(1)</script>",
      "rgba(0, 0, 0, 0.5) 0px 4px 11px 0px, ".repeat(100),
    ]
  ) assertEquals(computedShadowLayers(hostile), [], hostile);
  // A color past 255 is held at 255; an alpha past 1 is clamped.
  assertEquals(computedShadowLayers("rgba(999, 0, 0, 7) 0px 1px")[0]?.color, 0xff0000);
  assertEquals(computedShadowLayers("rgba(999, 0, 0, 7) 0px 1px")[0]?.alpha, 1);
});

Deno.test("body anatomy: two shadows differ by the layer count, a length, a color or an opacity", () => {
  const light = computedShadowLayers("rgba(30, 28, 20, 0.16) 0px 4px 11px 0px");
  assertEquals(shadowDifferences(light, light), []);
  assertEquals(shadowDifferences(light, []).length, 1);
  assertEquals(
    shadowDifferences(light, computedShadowLayers("rgba(30, 28, 20, 0.16) 0px 4.4px 11px 0px")),
    [],
  );
  assertEquals(
    shadowDifferences(light, computedShadowLayers("rgba(30, 28, 20, 0.16) 0px 6px 11px 0px"))
      .length,
    1,
  );
  assertEquals(
    shadowDifferences(light, computedShadowLayers("rgba(0, 0, 0, 0.16) 0px 4px 11px 0px")).length,
    1,
  );
  assertEquals(
    shadowDifferences(light, computedShadowLayers("rgba(30, 28, 20, 0.02) 0px 4px 11px 0px"))
      .length,
    1,
  );
  // A number that is not a number always differs.
  const [layer] = light;
  assert(layer !== undefined);
  assertEquals(shadowDifferences([{ ...layer, blur: Number.NaN }], light).length, 1);
});

Deno.test("body anatomy: a shadow's opacity below an edge follows its Gaussian and fades out", () => {
  const layers = computedShadowLayers("rgba(30, 28, 20, 0.16) 0px 4px 11px 0px");
  // At the edge, 4 of a sigma of 5.5 is inside the box: 0.16 of 0.766.
  assert(Math.abs(shadowOpacityAt(layers, [4], 0) - 0.1226) < 0.002);
  assert(shadowOpacityAt(layers, [4], 3) < shadowOpacityAt(layers, [4], 1));
  assert(shadowOpacityAt(layers, [4], 100) < 1e-6);
  // Far inside the box it is the layer's whole opacity; two layers lie over each other.
  assert(Math.abs(shadowOpacityAt(layers, [4], -100) - 0.16) < 1e-6);
  const doubled = shadowOpacityAt([...layers, ...layers], [4, 4], -100);
  assert(Math.abs(doubled - (1 - 0.84 * 0.84)) < 1e-6);
  assertEquals(shadowOpacityAt([], [], 0), 0);
  assertEquals(shadowOpacityAt(layers, [4], Number.NaN), 0);
  assertEquals(shadowOpacityAt(layers, [4], Number.POSITIVE_INFINITY), 0);
});
