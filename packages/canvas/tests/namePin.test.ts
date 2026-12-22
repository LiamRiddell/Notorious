/**
 * @module
 * Tests for pinning a frame's name to the visible edge of its frame (../src/namePin.ts): a
 * corner on screen leaves the name where it is, a corner off screen slides it onto the frame's
 * visible part, a field being typed in stays whole on the canvas, and numbers that cannot be drawn
 * leave the name alone.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { isPinned, type NamePin, type PinInput, pinName, samePin } from "../src/namePin.ts";

const VIEW = { width: 1184, height: 884 };

/**
 * An input with a 420 by 280 frame at the board's origin, seen at 100% from the origin.
 */
function input(fields: Partial<PinInput> = {}): PinInput {
  return {
    rect: { x: 0, y: 0, w: 420, h: 280 },
    camera: { x: -100, y: -100, zoom: 1 },
    viewport: VIEW,
    band: 24,
    minimum: 0,
    whole: false,
    ...fields,
  };
}

/**
 * The pin of an input, failing when there is none.
 */
function pinned(fields: Partial<PinInput> = {}): NamePin {
  const pin = pinName(input(fields));
  assert(pin !== null);
  return pin;
}

Deno.test("name pin: a corner on screen leaves the name where it is", () => {
  const pin = pinned();
  assertEquals(pin, { dx: 0, dy: 0, width: 420 });
  assertEquals(isPinned(pin), false);
  // Seen at 200% with the corner still on screen.
  assertEquals(pinned({ camera: { x: -10, y: -40, zoom: 2 } }), { dx: 0, dy: 0, width: 840 });
});

Deno.test("name pin: a corner off the left or the top slides the name onto the frame", () => {
  // The frame's left edge is 150 pixels left of the canvas: the name starts at the canvas's edge.
  const left = pinned({ camera: { x: 150, y: -100, zoom: 1 } });
  assertEquals(left, { dx: 150, dy: 0, width: 270 });
  // Its top is 60 pixels above, so its band (24 above the top) is moved down onto the frame.
  const top = pinned({ camera: { x: -100, y: 60, zoom: 1 } });
  assertEquals(top, { dx: 0, dy: 84, width: 420 });
  assert(isPinned(top));
  // Both at 400%, the story's case: the frame is 1680 wide and its corner far off.
  const both = pinned({ camera: { x: 60, y: 40, zoom: 4 } });
  assertEquals(both.dx, 240);
  assertEquals(both.dy, 160 + 24);
  assertEquals(both.width, 1680 - 240);
});

Deno.test("name pin: a name only read is cut to the canvas when it is pinned, a corner on screen keeps its edge", () => {
  // Left of the canvas and wider than it: cut at the canvas's right edge.
  const cut = pinned({ camera: { x: 100, y: -100, zoom: 4 }, whole: true });
  assertEquals(cut.width, VIEW.width);
  assertEquals(cut.dx, 400);
  // Not kept whole: the name runs on to the frame's right edge.
  assertEquals(pinned({ camera: { x: 100, y: -100, zoom: 4 } }).width, 420 * 4 - 400);
});

Deno.test("name pin: a field being typed in is whole on the canvas with room for the caret", () => {
  const wide = { camera: { x: 150, y: 100, zoom: 4 }, whole: true, minimum: 160 } as const;
  const pin = pinned(wide);
  assert(pin.width >= 160 && pin.width <= VIEW.width);
  assertEquals(pin.dx >= 0, true);
  // Its box, in canvas pixels, is inside the canvas.
  const left = (0 - 150) * 4 + pin.dx;
  const top = (0 - 100) * 4 - 24 + pin.dy;
  assert(left >= 0 && left + pin.width <= VIEW.width);
  assert(top >= 0 && top + 24 <= VIEW.height);
  // Only the frame's last 40 pixels are on screen: the field keeps its 160 pixels.
  const sliver = pinned({ camera: { x: 380, y: -100, zoom: 1 }, whole: true, minimum: 160 });
  assertEquals(sliver.width, 160);
  // The canvas comes first: the field starts at the canvas's left edge, spilling past the sliver.
  assertEquals(-380 + sliver.dx, 0);
});

Deno.test("name pin: a frame smaller than the field gives the field the frame's width, never more", () => {
  const small = pinned({
    rect: { x: 0, y: 0, w: 50, h: 40 },
    camera: { x: 20, y: 10, zoom: 1 },
    whole: true,
    minimum: 160,
  });
  assertEquals(small.width, 50);
  assertEquals(small.dx, 20);
});

Deno.test("name pin: a frame off the canvas is left at its corner and a frame past the bottom too", () => {
  // Wholly to the left of the canvas, and wholly above it: nothing is shown, so nothing moves.
  assertEquals(pinned({ camera: { x: 900, y: -100, zoom: 1 } }).dx, 0);
  assert(pinName(input({ camera: { x: -100, y: 2000, zoom: 1 } })) !== null);
  // Below the canvas, the name stays at its corner: it is not pulled up onto the canvas.
  const below = pinned({ camera: { x: -100, y: -2000, zoom: 1 }, whole: true });
  assertEquals(below.dy, 0);
});

Deno.test("name pin: numbers that cannot be drawn give no pin", () => {
  const bad = NUMERIC_EDGES.filter((number) => !Number.isFinite(number));
  assert(bad.length > 0);
  for (const value of bad) {
    assertEquals(pinName(input({ rect: { x: value, y: 0, w: 420, h: 280 } })), null);
    assertEquals(pinName(input({ rect: { x: 0, y: value, w: 420, h: 280 } })), null);
    assertEquals(pinName(input({ rect: { x: 0, y: 0, w: value, h: 280 } })), null);
    assertEquals(pinName(input({ rect: { x: 0, y: 0, w: 420, h: value } })), null);
    assertEquals(pinName(input({ camera: { x: value, y: 0, zoom: 1 } })), null);
    assertEquals(pinName(input({ camera: { x: 0, y: value, zoom: 1 } })), null);
    assertEquals(pinName(input({ camera: { x: 0, y: 0, zoom: value } })), null);
    assertEquals(pinName(input({ viewport: { width: value, height: 800 } })), null);
    assertEquals(pinName(input({ viewport: { width: 800, height: value } })), null);
    assertEquals(pinName(input({ band: value })), null);
    assertEquals(pinName(input({ minimum: value })), null);
  }
});

Deno.test("name pin: a zoom, canvas, band or rectangle at or below nothing gives no pin", () => {
  for (const zoom of [0, -1, -0.0001]) {
    assertEquals(pinName(input({ camera: { x: 0, y: 0, zoom } })), null);
  }
  assertEquals(pinName(input({ viewport: { width: 0, height: 800 } })), null);
  assertEquals(pinName(input({ viewport: { width: 800, height: -5 } })), null);
  assertEquals(pinName(input({ band: 0 })), null);
  assertEquals(pinName(input({ rect: { x: 0, y: 0, w: -1, h: 10 } })), null);
  assertEquals(pinName(input({ rect: { x: 0, y: 0, w: 10, h: -1 } })), null);
});

Deno.test("name pin: huge and tiny numbers give a pin or none, never a number that is not finite", () => {
  for (const big of [1e15, -1e15, Number.MAX_VALUE, Number.MIN_VALUE]) {
    for (const rect of [{ x: big, y: big, w: 420, h: 280 }, { x: 0, y: 0, w: big, h: big }]) {
      const pin = pinName(input({ rect, camera: { x: big, y: -big, zoom: 4 }, whole: true }));
      if (pin === null) continue;
      assert([pin.dx, pin.dy, pin.width].every(Number.isFinite));
    }
  }
});

Deno.test("name pin: isPinned and samePin tell a moved name from one at its corner", () => {
  assertEquals(isPinned(null), false);
  assertEquals(isPinned({ dx: 0, dy: 0, width: 5 }), false);
  assertEquals(isPinned({ dx: 1, dy: 0, width: 5 }), true);
  assertEquals(isPinned({ dx: 0, dy: -1, width: 5 }), true);
  assertEquals(samePin(null, null), true);
  assertEquals(samePin(null, { dx: 0, dy: 0, width: 1 }), false);
  assertEquals(samePin({ dx: 1, dy: 2, width: 3 }, { dx: 1, dy: 2, width: 3 }), true);
  assertEquals(samePin({ dx: 1, dy: 2, width: 3 }, { dx: 1, dy: 2, width: 4 }), false);
});
