/**
 * @module
 * The kit places its menus, flyouts and popovers on whole device pixels (#1790, the patch in
 * tools/kitPatches.ts): `Nui.utils.place` answers a corner that lands on a device pixel at 100%,
 * 125%, 150% and 200%, and a ratio that is not a positive number reads as 100%.
 */
import { assert, assertEquals } from "@std/assert";
import { Nui } from "../kit.ts";

/**
 * True when `value` at `ratio` lands on a whole device pixel.
 */
function onDevicePixel(value: number, ratio: number): boolean {
  return Math.abs(value * ratio - Math.round(value * ratio)) < 1e-9;
}

/**
 * Places a 173.3 by 91.7 popup under an anchor a fraction of a pixel off, at `ratio`.
 */
function placedAt(ratio: unknown) {
  const saved = Reflect.get(globalThis, "devicePixelRatio");
  Reflect.set(globalThis, "devicePixelRatio", ratio);
  try {
    return Nui.utils.place(
      { x: 100.37, y: 200.29, width: 40.11, height: 40.4 },
      { width: 173.3, height: 91.7 },
      { width: 1200, height: 800 },
      "bottom-start",
    );
  } finally {
    Reflect.set(globalThis, "devicePixelRatio", saved);
  }
}

Deno.test("kit popups: an anchored popup's corner sits on whole device pixels at four ratios (#1790)", () => {
  for (const ratio of [1, 1.25, 1.5, 2]) {
    const placed = placedAt(ratio);
    assert(placed !== null, String(ratio));
    assert(onDevicePixel(placed.left, ratio), `left ${placed.left} at ${ratio}`);
    assert(onDevicePixel(placed.top, ratio), `top ${placed.top} at ${ratio}`);
  }
});

Deno.test("kit popups: hostile ratios read as 100%, never a corner that is no number", () => {
  const plain = placedAt(1);
  for (const ratio of [0, -2, Number.NaN, Number.POSITIVE_INFINITY, "2", null]) {
    const placed = placedAt(ratio);
    assertEquals(placed?.left, plain?.left, String(ratio));
    assertEquals(placed?.top, plain?.top, String(ratio));
  }
});

Deno.test("kit popups: every kit file that rounds to device pixels declares the rounding itself", async () => {
  // The bundle wraps each kit file in its own function, so a helper declared in one cannot be
  // called from another: a menu at a point threw "nuiDevicePixel is not defined" when it was.
  const bundle = await Deno.readTextFile(new URL("../src/kit/bundle.js", import.meta.url));
  const files = bundle.split(/^\(function \(\) \{$/m).slice(1);
  const calling = files.filter((file) => file.includes("nuiDevicePixel("));
  assert(calling.length >= 2, "U.place and placeAt both round");
  for (const file of calling) {
    assertEquals(file.split("function nuiDevicePixel(").length - 1, 1);
  }
});
