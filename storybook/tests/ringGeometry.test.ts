import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { fitsWithin, grownBy, shadowLayers } from "../harness/ringGeometry.ts";

const WINDOW = { left: 0, top: 0, right: 1280, bottom: 800 };

Deno.test("ring geometry: a control with the ring's reach to spare is whole", () => {
  // The mark at control-sm 32 in the 40 strip, x from 8: 4 above and below.
  const mark = { left: 8, top: 4, right: 40, bottom: 36 };
  assert(fitsWithin(grownBy(mark, 4), WINDOW));
});

Deno.test("ring geometry: the 36 control that ADR-0516 replaced is cut at the window's top", () => {
  const old = { left: 8, top: 2, right: 44, bottom: 38 };
  assert(!fitsWithin(grownBy(old, 4), WINDOW), "its ring starts at -2");
});

Deno.test("ring geometry: a flush caption button's own box is inside, its outer ring is not", () => {
  const close = { left: 1234, top: 0, right: 1280, bottom: 40 };
  assert(fitsWithin(close, WINDOW));
  assert(!fitsWithin(grownBy(close, 4), WINDOW));
});

Deno.test("ring geometry: a tenth of a pixel of rounding is allowed and no more", () => {
  assert(fitsWithin({ left: -0.1, top: 0, right: 10, bottom: 10 }, WINDOW));
  assert(!fitsWithin({ left: -0.2, top: 0, right: 10, bottom: 10 }, WINDOW));
});

Deno.test("ring geometry: a side that is not a number is never inside", () => {
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assert(!fitsWithin({ left: edge, top: 0, right: 10, bottom: 10 }, WINDOW), String(edge));
    assert(!fitsWithin({ left: 0, top: 0, right: 10, bottom: 10 }, { ...WINDOW, bottom: edge }));
  }
});

Deno.test("ring geometry: a box grown by nothing is the box, and by a negative reach shrinks", () => {
  const box = { left: 1, top: 2, right: 3, bottom: 4 };
  assertEquals(grownBy(box, 0), box);
  assertEquals(grownBy(box, -1), { left: 2, top: 3, right: 2, bottom: 3 });
});

Deno.test("ring geometry: shadow layers split at the commas between layers, not inside a color", () => {
  assertEquals(
    shadowLayers("rgb(255, 255, 255) 0px 0px 0px 2px, rgb(11, 132, 221) 0px 0px 0px 4px"),
    ["rgb(255, 255, 255) 0px 0px 0px 2px", "rgb(11, 132, 221) 0px 0px 0px 4px"],
  );
  assertEquals(shadowLayers("none"), ["none"]);
  assertEquals(shadowLayers(""), []);
  assertEquals(shadowLayers(" , "), []);
});
