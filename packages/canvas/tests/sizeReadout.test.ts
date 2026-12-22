/**
 * @module
 * The size readout while resizing (#72): its text at ordinary, boundary and hostile sizes, and
 * where its pill goes: under the box, held on screen when the box's bottom is off it, clear of the
 * dragged handle, at 5% and at 400%.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  HANDLE_CLEAR,
  SIZE_PILL_GAP,
  SIZE_PILL_HEIGHT,
  SIZE_PILL_MARGIN,
  sizePillPlace,
  sizeText,
} from "../src/sizeReadout.ts";

const SCREEN = Object.freeze({ width: 800, height: 600 });

Deno.test("size readout: whole board units, width first", () => {
  assertEquals(sizeText(320, 200), "320 × 200");
  assertEquals(sizeText(1, 1), "1 × 1");
  assertEquals(sizeText(40, 40), "40 × 40");
  assertEquals(sizeText(1e6, 1e6), "1000000 × 1000000");
  assertEquals(sizeText(319.6, 200.4), "320 × 200");
  assertEquals(sizeText(0, 0), "0 × 0");
  assertEquals(sizeText(1e300, 4), "1000000 × 4", "held to the largest block");
});

Deno.test("size readout: a size that is no number from a hostile preview reads nothing", () => {
  for (const value of [NaN, Infinity, -Infinity, -1]) {
    assertEquals(sizeText(value, 10), null, String(value));
    assertEquals(sizeText(10, value), null, String(value));
  }
  for (const value of NUMERIC_EDGES) {
    const text = sizeText(value, 10);
    assert(text === null || /^\d+ × 10$/.test(text), String(value));
  }
});

Deno.test("size readout: the pill sits centered under the box", () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };
  const at = sizePillPlace(box, { x: 300, y: 50 }, 80, SCREEN);
  assertEquals(at, { x: 160, y: 200 + SIZE_PILL_GAP });
});

Deno.test("size readout: the pill stays on screen when the box's bottom is off it", () => {
  const tall = { x: 100, y: 100, w: 200, h: 5_000 };
  const at = sizePillPlace(tall, { x: 300, y: 50 }, 80, SCREEN);
  assertEquals(at?.y, SCREEN.height - SIZE_PILL_HEIGHT - SIZE_PILL_MARGIN);
  // Off the left and right edges too.
  const left = sizePillPlace({ x: -500, y: 0, w: 100, h: 10 }, { x: 0, y: 0 }, 80, SCREEN);
  assertEquals(left?.x, SIZE_PILL_MARGIN);
  const right = sizePillPlace({ x: 2_000, y: 0, w: 100, h: 10 }, { x: 0, y: 0 }, 80, SCREEN);
  assertEquals(right?.x, SCREEN.width - 80 - SIZE_PILL_MARGIN);
});

Deno.test("size readout: the pill never covers the dragged handle", () => {
  // The bottom middle handle under the pill's place: the pill goes clear below it.
  const box = { x: 100, y: 100, w: 200, h: 100 };
  const handle = { x: 200, y: 200 };
  const at = sizePillPlace(box, handle, 80, SCREEN);
  assert(at !== null);
  assertEquals(at.y, handle.y + HANDLE_CLEAR);
  // With no room below, above it.
  const low = { x: 100, y: 470, w: 200, h: 100 };
  const lowHandle = { x: 200, y: 570 };
  const above = sizePillPlace(low, lowHandle, 80, SCREEN);
  assert(above !== null);
  assert(above.y + SIZE_PILL_HEIGHT <= lowHandle.y - HANDLE_CLEAR + 1, JSON.stringify(above));
  // A corner handle beside the pill leaves it where it is.
  const corner = sizePillPlace(box, { x: 300, y: 200 }, 80, SCREEN);
  assertEquals(corner?.y, 200 + SIZE_PILL_GAP);
});

Deno.test("size readout: at 5% and 400% the pill sits under the box on screen", () => {
  const board = { x: 100, y: 100, w: 320, h: 200 };
  for (const zoom of [0.05, 4]) {
    const camera = { x: 0, y: 0, zoom };
    const box = {
      x: (board.x - camera.x) * zoom,
      y: (board.y - camera.y) * zoom,
      w: board.w * zoom,
      h: board.h * zoom,
    };
    const at = sizePillPlace(box, { x: box.x + box.w, y: box.y + box.h }, 80, SCREEN);
    assert(at !== null, String(zoom));
    assert(at.y >= SIZE_PILL_MARGIN && at.y + SIZE_PILL_HEIGHT <= SCREEN.height, String(zoom));
    assert(at.x >= SIZE_PILL_MARGIN && at.x + 80 <= SCREEN.width, String(zoom));
  }
});

Deno.test("size readout: anything that is no number places nothing", () => {
  assertEquals(sizePillPlace({ x: NaN, y: 0, w: 1, h: 1 }, { x: 0, y: 0 }, 80, SCREEN), null);
  assertEquals(sizePillPlace({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: Infinity }, 80, SCREEN), null);
  assertEquals(sizePillPlace({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0 }, NaN, SCREEN), null);
});
