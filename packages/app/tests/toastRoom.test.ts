/**
 * @module
 * The room the toast stack stands in: the canvas's own sides and foot, in whole pixels, and none
 * for a canvas that cannot be trusted, so the stack keeps the whole window instead.
 */
import { assertEquals } from "@std/assert";
import { floatingObstacles, ROOM_PROPERTIES, toastRoom } from "../src/toastRoom.ts";

Deno.test("the room is the canvas's gap to the window on each side and the foot", () => {
  // The board card of a 1280 by 800 window with the docked chat column on the right.
  assertEquals(toastRoom({ x: 8, y: 40, w: 864, h: 752 }, 1280, 800), {
    left: 8,
    right: 408,
    floor: 8,
  });
  assertEquals(toastRoom({ x: 0, y: 0, w: 1280, h: 800 }, 1280, 800), {
    left: 0,
    right: 0,
    floor: 0,
  });
});

Deno.test("a fraction of a pixel is rounded, never drawn", () => {
  assertEquals(toastRoom({ x: 8.4, y: 40, w: 863.2, h: 752.5 }, 1280, 800), {
    left: 8,
    right: 408,
    floor: 8,
  });
});

Deno.test("no canvas, no size and a canvas outside the window give no room", () => {
  assertEquals(toastRoom(null, 1280, 800), null);
  assertEquals(toastRoom({ x: 0, y: 0, w: 0, h: 10 }, 1280, 800), null);
  assertEquals(toastRoom({ x: 0, y: 0, w: 10, h: -1 }, 1280, 800), null);
  assertEquals(toastRoom({ x: 0, y: 0, w: 10, h: 10 }, 0, 800), null);
  assertEquals(toastRoom({ x: 0, y: 0, w: 10, h: 10 }, 1280, 0), null);
  // Mid layout the canvas can be wider than the window: not a room to stand in.
  assertEquals(toastRoom({ x: 0, y: 0, w: 2000, h: 10 }, 1280, 800), null);
  assertEquals(toastRoom({ x: -5, y: 0, w: 10, h: 10 }, 1280, 800), null);
  assertEquals(toastRoom({ x: 0, y: 0, w: 10, h: 900 }, 1280, 800), null);
});

Deno.test("hostile numbers give no room", () => {
  assertEquals(toastRoom({ x: Number.NaN, y: 0, w: 10, h: 10 }, 1280, 800), null);
  assertEquals(toastRoom({ x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 }, 1280, 800), null);
  assertEquals(toastRoom({ x: 0, y: 0, w: 10, h: 10 }, Number.NaN, 800), null);
  assertEquals(toastRoom({ x: 0, y: 0, w: 10, h: 10 }, 1280, Number.NEGATIVE_INFINITY), null);
});

Deno.test("the room is written as three properties named for what the stylesheet reads", () => {
  assertEquals(ROOM_PROPERTIES.map(([name]) => name), [
    "--toast-room-left",
    "--toast-room-right",
    "--toast-room-floor",
  ]);
});

const BOARD = { x: 8, y: 40, w: 864, h: 752 };
const ZOOM = { x: 626, y: 737, w: 238, h: 43 };

Deno.test("a zoom card the centered toast would cover moves it left to stand chrome-gap clear", () => {
  const room = toastRoom(BOARD, 1280, 800, [ZOOM]);
  // The toast's right edge is the card's left edge less the gap: 626 - 8 = 618, so its span is
  // 384 wide ending there, and the stack stands over exactly that span.
  assertEquals(room, { left: 234, right: 1280 - 618, floor: 8 });
});

Deno.test("a card the toast does not reach leaves it centered on the board", () => {
  const wide = { x: 8, y: 40, w: 1264, h: 752 };
  const card = { x: 1025, y: 737, w: 238, h: 43 };
  // Centered on the board (640): the span is symmetric about it, the card's side only bounds it.
  assertEquals(toastRoom(wide, 1280, 800, [card]), { left: 263, right: 263, floor: 8 });
});

Deno.test("an obstacle on the start side moves the toast the other way, as in a mirrored language", () => {
  const card = { x: 416, y: 737, w: 238, h: 43 };
  const room = toastRoom({ x: 408, y: 40, w: 864, h: 752 }, 1280, 800, [card]);
  // The card ends at 654, so the toast starts at 662 and runs 384 to 1046.
  assertEquals(room, { left: 662, right: 1280 - 1046, floor: 8 });
});

Deno.test("a canvas too narrow for the toast beside the card holds it at the middle of what is left", () => {
  const room = toastRoom({ x: 0, y: 0, w: 500, h: 800 }, 500, 800, [{
    x: 300,
    y: 700,
    w: 200,
    h: 40,
  }]);
  // The free span is 0 to 292, narrower than a toast, so the stack is that span.
  assertEquals(room, { left: 0, right: 500 - 292, floor: 0 });
});

Deno.test("an obstacle that leaves no room, or is not a rectangle, is ignored", () => {
  assertEquals(toastRoom(BOARD, 1280, 800, [{ x: 0, y: 700, w: 2000, h: 40 }]), {
    left: 8,
    right: 408,
    floor: 8,
  });
  assertEquals(toastRoom(BOARD, 1280, 800, [{ x: Number.NaN, y: 0, w: 1, h: 1 }]), {
    left: 8,
    right: 408,
    floor: 8,
  });
});

Deno.test("only parts that float in the lower half count, placed in the window's pixels", () => {
  const parts = [
    { rect: { x: 618, y: 697, w: 238, h: 43 }, edge: "none" },
    { rect: { x: 618, y: 20, w: 238, h: 43 }, edge: "none" },
    { rect: { x: 0, y: 600, w: 50, h: 100 }, edge: "left" },
    { rect: { x: 100, y: 700, w: 400, h: 40 }, edge: "bottom" },
    { rect: { x: Number.NaN, y: 700, w: 1, h: 1 }, edge: "none" },
  ];
  assertEquals(floatingObstacles(BOARD, parts), [{ x: 626, y: 737, w: 238, h: 43 }]);
  assertEquals(floatingObstacles(BOARD, []), []);
});
