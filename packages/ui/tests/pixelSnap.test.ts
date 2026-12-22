import { assert, assertEquals, assertThrows } from "@std/assert";
import { VALUE_EDGES } from "#test-kit";
import {
  MAX_PIXEL_RATIO,
  MAX_SNAP_COORDINATE,
  pixelRatio,
  PixelSnapError,
  snapPointToDevicePixels,
  snapToDevicePixels,
} from "../module.ts";

/**
 * True when `value` at `ratio` lands on a whole device pixel.
 */
function onDevicePixel(value: number, ratio: number): boolean {
  return Math.abs(value * ratio - Math.round(value * ratio)) < 1e-9;
}

Deno.test("pixel snap: rounds to whole device pixels at 1, 1.25, 1.5 and 2", () => {
  assertEquals(snapToDevicePixels(10.4, 1), 10);
  assertEquals(snapToDevicePixels(10.6, 1), 11);
  assertEquals(snapToDevicePixels(10.3, 2), 10.5);
  assertEquals(snapToDevicePixels(10.2, 1.5), 10);
  assertEquals(snapToDevicePixels(10.5, 1.5), 32 / 3);
  for (const ratio of [1, 1.25, 1.5, 2]) {
    for (const value of [0, 0.1, 7.77, 123.456, -42.3, 999.99]) {
      const snapped = snapToDevicePixels(value, ratio);
      assert(onDevicePixel(snapped, ratio), `${value} at ${ratio} gave ${snapped}`);
      assert(Math.abs(snapped - value) <= 0.5 / ratio + 1e-9, "moves at most half a device pixel");
    }
  }
});

Deno.test("pixel snap: boundary: a half rounds up, negatives round toward up, minus zero is zero", () => {
  assertEquals(snapToDevicePixels(0.5, 1), 1);
  assertEquals(snapToDevicePixels(-0.5, 1), 0);
  assert(Object.is(snapToDevicePixels(-0.4, 1), 0), "no minus zero in a style");
  assertEquals(snapToDevicePixels(-1.5, 1), -1);
  assertEquals(snapToDevicePixels(0.25, 2), 0.5);
  assertEquals(snapPointToDevicePixels({ x: 3.3, y: -7.7 }, 1), { x: 3, y: -8 });
});

Deno.test("pixel snap: the page's ratio is read and checked", () => {
  const saved = Reflect.get(globalThis, "devicePixelRatio");
  try {
    Reflect.set(globalThis, "devicePixelRatio", 2);
    assertEquals(pixelRatio(), 2);
    assertEquals(snapToDevicePixels(1.3), 1.5);
    for (const odd of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "2", null]) {
      Reflect.set(globalThis, "devicePixelRatio", odd);
      assertEquals(pixelRatio(), 1, String(odd));
    }
  } finally {
    Reflect.set(globalThis, "devicePixelRatio", saved);
  }
  assertEquals(pixelRatio(1e9), MAX_PIXEL_RATIO);
  assertEquals(pixelRatio(1.25), 1.25);
});

Deno.test("pixel snap: hostile: a far coordinate is held, and a coordinate that is no number is refused", () => {
  assertEquals(snapToDevicePixels(1e12, 1), MAX_SNAP_COORDINATE);
  assertEquals(snapToDevicePixels(-1e12, 1), -MAX_SNAP_COORDINATE);
  assertEquals(snapToDevicePixels(Number.POSITIVE_INFINITY, 1), MAX_SNAP_COORDINATE);
  assertEquals(snapToDevicePixels(Number.NEGATIVE_INFINITY, 2), -MAX_SNAP_COORDINATE);
  assertThrows(() => snapToDevicePixels(Number.NaN, 1), PixelSnapError, "must be a number");
  for (const value of VALUE_EDGES) {
    if (typeof value === "number" && !Number.isNaN(value)) continue;
    assertThrows(() => Reflect.apply(snapToDevicePixels, undefined, [value, 1]), PixelSnapError);
  }
  // A hostile ratio never makes a coordinate that is not finite.
  for (const ratio of [Number.NaN, -2, 0, 1e300]) {
    assert(Number.isFinite(snapToDevicePixels(12.34, ratio)), String(ratio));
  }
});
