/**
 * @module
 * Where a dragged connector end attaches (#48): a side within 12 screen pixels of its middle (11,
 * 12 and 13 pixels), the exact outline point within 8, `auto` elsewhere inside, Ctrl taking the
 * nearest outline point, fractions kept short and inside the box, the five snap points, and
 * points and zooms that are no number taking nothing. Free ends (ADR-0089): Shift's 45 degree
 * steps, a free point's rounding, where a held line enters a block, and where it is held from.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present } from "#test-kit";
import type { OutlinedBlock } from "@notorious/model/blocks";
import {
  entryPoint,
  exactEnd,
  fractionsOf,
  freePoint,
  originOf,
  snapAngle,
  snapEnd,
  snapPoints,
} from "../src/connectorSnap.ts";

const STICKY: OutlinedBlock = { kind: "sticky", x: 300, y: 400, w: 200, h: 200 };

Deno.test("connector snap: a side's middle takes the end within 12 pixels", () => {
  assertEquals(snapEnd("c", STICKY, { x: 311, y: 500 }, 1, false)?.anchor, "left");
  assertEquals(snapEnd("c", STICKY, { x: 312, y: 500 }, 1, false)?.anchor, "left");
  assertEquals(snapEnd("c", STICKY, { x: 313, y: 500 }, 1, false)?.anchor, "auto");
  // At half zoom, 12 pixels reach 24 units.
  assertEquals(snapEnd("c", STICKY, { x: 323, y: 500 }, 0.5, false)?.anchor, "left");
  const top = present(snapEnd("c", STICKY, { x: 405, y: 396 }, 1, false));
  assertEquals([top.anchor, top.point], ["top", { x: 400, y: 400 }]);
});

Deno.test("connector snap: the outline takes an exact point within 8 pixels, else auto", () => {
  assertEquals(snapEnd("c", STICKY, { x: 330, y: 407 }, 1, false)?.anchor, { x: 0.15, y: 0 });
  assertEquals(snapEnd("c", STICKY, { x: 330, y: 409 }, 1, false)?.anchor, "auto");
  const middle = present(snapEnd("c", STICKY, { x: 400, y: 500 }, 1, false));
  assertEquals([middle.anchor, middle.point], ["auto", { x: 400, y: 500 }]);
  // Ctrl takes the nearest outline point, even near a side's middle.
  assertEquals(snapEnd("c", STICKY, { x: 305, y: 500 }, 1, true)?.anchor, { x: 0, y: 0.5 });
  // On a circle the exact point is on the round outline, not the box.
  const circle = { ...STICKY, kind: "shape", style: { shape: "circle" } };
  const near = present(snapEnd("c", circle, { x: 330, y: 430 }, 1, true));
  assert(Math.abs(Math.hypot(near.point.x - 400, near.point.y - 500) - 100) < 2);
});

Deno.test("connector snap: fractions are short and held to the box; four snap points", () => {
  assertEquals(fractionsOf(STICKY, { x: 333.33333, y: 400 }), { x: 0.1667, y: 0 });
  assertEquals(fractionsOf(STICKY, { x: 0, y: 9_000 }), { x: 0, y: 1 });
  assertEquals(fractionsOf({ ...STICKY, w: 0 }, { x: 300, y: 400 }), { x: 0.5, y: 0 });
  // The sides' middles only: the block's own middle takes an end with no dot there.
  assertEquals(snapPoints(STICKY), [
    { x: 400, y: 400 },
    { x: 500, y: 500 },
    { x: 400, y: 600 },
    { x: 300, y: 500 },
  ]);
  assertEquals(snapEnd("c", STICKY, { x: 400, y: 500 }, 1, false)?.anchor, "auto");
  // A turned block's dots turn with it: a quarter turn puts the top one on the right.
  const turned = snapPoints({ ...STICKY, rotation: 90 });
  assertEquals(turned.map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) })), [
    { x: 500, y: 500 },
    { x: 400, y: 600 },
    { x: 300, y: 500 },
    { x: 400, y: 400 },
  ]);
});

Deno.test("hostile: a point or a zoom that is no number snaps nowhere", () => {
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(snapEnd("c", STICKY, { x: value, y: 500 }, 1, false), null);
    assertEquals(snapEnd("c", STICKY, { x: 400, y: 500 }, value, false), null);
  }
  assertEquals(snapEnd("c", STICKY, { x: 400, y: 500 }, 0, false), null);
  assertEquals(snapEnd("c", STICKY, { x: 400, y: 500 }, -1, false), null);
});

Deno.test("free ends: Shift holds a line to the nearest 45 degree step from its other end", () => {
  const origin = { x: 100, y: 100 };
  const at = (degrees: number, length = 200) => ({
    x: origin.x + length * Math.cos((degrees * Math.PI) / 180),
    y: origin.y + length * Math.sin((degrees * Math.PI) / 180),
  });
  // 22 degrees stays level and 23 goes to 45; each as far along as the pointer reaches.
  const level = snapAngle(origin, at(22));
  assertEquals(level.y, 100);
  assert(Math.abs(level.x - (100 + 200 * Math.cos((22 * Math.PI) / 180))) < 1e-9);
  const diagonal = snapAngle(origin, at(23));
  assert(Math.abs(diagonal.x - diagonal.y) < 1e-9, "on the 45 degree line");
  // Every one of the eight directions, upwards and backwards included.
  for (let step = 0; step < 8; step++) {
    const held = snapAngle(origin, at(step * 45 + 10));
    const angle = Math.atan2(held.y - origin.y, held.x - origin.x) * 180 / Math.PI;
    // Compared round the circle, so 180 and -180 are the same direction.
    const off = ((angle - step * 45) % 360 + 540) % 360 - 180;
    assert(Math.abs(off) < 1e-9, `${step}: ${angle}`);
  }
  // Straight up keeps the other end's x exactly.
  assertEquals(snapAngle(origin, { x: 103, y: -200 }), { x: 100, y: -200 });
  // The other end itself, or a point that is no number, is left as it is.
  assertEquals(snapAngle(origin, origin), origin);
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(snapAngle(origin, { x: value, y: 0 }), { x: value, y: 0 });
    assertEquals(snapAngle({ x: value, y: 0 }, origin), origin);
  }
});

Deno.test("free ends: a free point keeps two decimal places, minus zero as zero", () => {
  assertEquals(freePoint({ x: 1.23456, y: -7.891 }), { x: 1.23, y: -7.89 });
  const zero = freePoint({ x: -0.001, y: -0 });
  assert(Object.is(zero.x, 0) && Object.is(zero.y, 0));
});

Deno.test("free ends: a held line enters a block where it crosses its box", () => {
  // From the left, level with the middle, into the left side's middle.
  assertEquals(entryPoint(STICKY, { x: 0, y: 500 }, { x: 450, y: 500 }), { x: 300, y: 500 });
  // Diagonally into the top left corner region.
  assertEquals(entryPoint(STICKY, { x: 200, y: 300 }, { x: 400, y: 500 }), { x: 300, y: 400 });
  // A line that starts inside, stops short, or passes by enters nowhere.
  assertEquals(entryPoint(STICKY, { x: 400, y: 500 }, { x: 900, y: 500 }), null);
  assertEquals(entryPoint(STICKY, { x: 0, y: 500 }, { x: 200, y: 500 }), null);
  assertEquals(entryPoint(STICKY, { x: 0, y: 0 }, { x: 900, y: 0 }), null);
  const exact = exactEnd("c", STICKY, { x: 300, y: 500 });
  assertEquals([exact.block, exact.anchor, exact.point], ["c", { x: 0, y: 0.5 }, {
    x: 300,
    y: 500,
  }]);
});

Deno.test("free ends: a line is held from a free end's point, an anchor's, or an auto block's middle", () => {
  assertEquals(originOf({ point: { x: 5, y: 6 } }), { x: 5, y: 6 });
  assertEquals(originOf({ block: STICKY, anchor: "top" }), { x: 400, y: 400 });
  assertEquals(originOf({ block: STICKY, anchor: "auto" }), { x: 400, y: 500 });
});

Deno.test("free ends: a divider's Shift holds it level or upright, 44 degrees level and 46 upright", () => {
  const origin = { x: 100, y: 100 };
  const at = (degrees: number, length = 200) => ({
    x: origin.x + length * Math.cos((degrees * Math.PI) / 180),
    y: origin.y + length * Math.sin((degrees * Math.PI) / 180),
  });
  assertEquals(snapAngle(origin, at(44), 90).y, 100, "44 degrees stays level");
  assertEquals(snapAngle(origin, at(46), 90).x, 100, "46 degrees goes upright");
  assertEquals(snapAngle(origin, at(181), 90).y, 100, "backwards, still level");
  assertEquals(snapAngle(origin, at(-89), 90).x, 100, "upwards, still upright");
  // 23 degrees is level for a divider, though a line goes to 45 there.
  assertEquals(snapAngle(origin, at(23), 90).y, 100);
  assert(snapAngle(origin, at(23)).y !== 100);
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(snapAngle(origin, { x: value, y: 0 }, 90), { x: value, y: 0 });
  }
});
