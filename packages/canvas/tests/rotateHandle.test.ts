/**
 * @module
 * Turning a block by hand (#97, ADR-0105): where the rotate handle sits at every zoom and turn,
 * the ring outside the corners, the pointer's direction and its dead zone, Shift's 15 degree steps
 * and the 2 degree snap to square angles, and the label, at ordinary, boundary and hostile values.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  angleLabel,
  pointerAngle,
  ROTATE_HANDLE_OFFSET,
  ROTATE_RING,
  ROTATE_STEP,
  rotateHandlePoint,
  snappedAngle,
  startsTurn,
} from "../src/rotateHandle.ts";

const BOX = Object.freeze({ x: 0, y: 0, w: 200, h: 100 });

Deno.test("rotate handle: off the bottom left corner, the same distance on screen at every zoom", () => {
  for (const zoom of [0.25, 1, 4]) {
    const at = rotateHandlePoint(BOX, 0, zoom);
    assertAlmostEquals(at.x, -ROTATE_HANDLE_OFFSET / zoom, 1e-9);
    assertAlmostEquals(at.y, 100 + ROTATE_HANDLE_OFFSET / zoom, 1e-9);
  }
  // A half turn takes it to the top right, turned with the block.
  const half = rotateHandlePoint(BOX, 180, 1);
  assertAlmostEquals(half.x, 200 + ROTATE_HANDLE_OFFSET, 1e-9);
  assertAlmostEquals(half.y, -ROTATE_HANDLE_OFFSET, 1e-9);
  // A zoom that is no number above zero reads as 1.
  for (const zoom of [0, -1, NaN, Infinity]) {
    const at = rotateHandlePoint(BOX, 0, zoom);
    assert(Number.isFinite(at.x) && Number.isFinite(at.y), String(zoom));
  }
});

Deno.test("rotate handle: the handle and the ring outside each corner start a turn; inside does not", () => {
  assert(startsTurn(BOX, 0, rotateHandlePoint(BOX, 0, 1), 1), "the handle");
  for (
    const corner of [{ x: -8, y: -8 }, { x: 208, y: -8 }, { x: 208, y: 108 }, { x: -8, y: 108 }]
  ) {
    assert(startsTurn(BOX, 0, corner, 1), JSON.stringify(corner));
  }
  assert(!startsTurn(BOX, 0, { x: 5, y: 5 }, 1), "inside the block");
  assert(!startsTurn(BOX, 0, { x: 100, y: -8 }, 1), "beside a side's middle");
  assert(!startsTurn(BOX, 0, { x: -ROTATE_RING - 2, y: -ROTATE_RING - 2 }, 1), "beyond the ring");
  // On a turned block the ring turns with its corners.
  const corner = { x: 100 + 100 * Math.SQRT2 + 6, y: 50 };
  assert(!startsTurn(BOX, 0, corner, 1));
  assert(startsTurn({ x: 0, y: 0, w: 100, h: 100 }, 45, { x: 50 + 50 * Math.SQRT2 + 6, y: 50 }, 1));
  for (const value of NUMERIC_EDGES) {
    if (typeof value !== "number" || Number.isFinite(value)) continue;
    assert(!startsTurn(BOX, 0, { x: value, y: 0 }, 1), String(value));
  }
});

Deno.test("rotate handle: the pointer's direction, and none in the dead zone", () => {
  const middle = { x: 0, y: 0 };
  assertEquals(pointerAngle(middle, { x: 10, y: 0 }, 1), 0);
  assertEquals(pointerAngle(middle, { x: 0, y: 10 }, 1), 90, "down is clockwise");
  assertEquals(pointerAngle(middle, { x: 0.5, y: 0 }, 1), null, "too near the middle");
  assertEquals(pointerAngle(middle, { x: NaN, y: 0 }, 1), null);
  assertEquals(pointerAngle(middle, { x: Infinity, y: 0 }, 1), null);
});

Deno.test("rotate handle: Shift steps by 15 degrees; without it, square angles snap within 2", () => {
  assertEquals(ROTATE_STEP, 15);
  assertEquals(snappedAngle(37, true), 30);
  assertEquals(snappedAngle(38, true), 45);
  assertEquals(snappedAngle(89, true), 90);
  assertEquals(snappedAngle(-7.6, true), -15);
  assertEquals(snappedAngle(450, true), 90);
  assertEquals(snappedAngle(88.5, false), 90);
  assertEquals(snappedAngle(87.9, false), 87.9);
  assertEquals(snappedAngle(181, false), 180);
  assertEquals(snappedAngle(-179, false), 180);
  assertEquals(snappedAngle(1.5, false), 0);
  assertEquals(snappedAngle(33.3, false), 33.3);
  for (const value of [NaN, Infinity, -Infinity]) {
    assertEquals(snappedAngle(value, true), 0);
    assertEquals(snappedAngle(value, false), 0);
  }
  for (let raw = -720; raw <= 720; raw += 13.7) {
    for (const shift of [true, false]) {
      const angle = snappedAngle(raw, shift);
      assert(angle > -180 && angle <= 180, `${raw} ${shift}`);
    }
  }
});

Deno.test("rotate handle: the label reads whole degrees", () => {
  assertEquals(angleLabel(0), "0°");
  assertEquals(angleLabel(-0), "0°");
  assertEquals(angleLabel(89.6), "90°");
  assertEquals(angleLabel(-180), "180°");
  assertEquals(angleLabel(-45.4), "-45°");
  assertEquals(angleLabel(NaN), "0°");
});
