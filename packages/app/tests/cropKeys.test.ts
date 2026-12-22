/**
 * @module
 * Crop mode by keyboard (#1826): which keys ask for a nudge, what the nudge does to the crop (a
 * move by 1 board unit, 10 with Shift; Ctrl or Cmd with an arrow resizes the right and bottom
 * sides), that the crop stays inside the picture and above its least size, that a preset keeps its
 * ratio, and that a key that is not an arrow, an arrow with Alt held and a hostile number change
 * nothing.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { ImageCrop } from "@notorious/protocol";
import { WHOLE_PICTURE } from "../src/cropGeometry.ts";
import {
  CROP_STEP,
  CROP_STEP_WITH_SHIFT,
  type CropNudge,
  cropNudge,
  nudgedCrop,
} from "../src/cropKeys.ts";

interface Keys {
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}
const NONE: Keys = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };

/**
 * A picture 400 by 200 board units, its crop least one share in twenty each way.
 */
const PICTURE = { w: 400, h: 200 } as const;
const LIMITS = { min: { w: 0.05, h: 0.05 }, ratio: null } as const;

/**
 * The nudge `key` asks for with `modifiers`, which a test needs to be one.
 */
function asked(key: string, modifiers: Partial<Keys> = {}): CropNudge {
  const nudge = cropNudge(key, { ...NONE, ...modifiers });
  assert(nudge !== null, key);
  return nudge;
}

Deno.test("crop keys: an arrow moves by one unit, Shift by ten, Ctrl or Cmd resizes", () => {
  assertEquals(asked("ArrowLeft"), { x: -1, y: 0, units: CROP_STEP, resize: false });
  assertEquals(asked("ArrowDown", { shiftKey: true }), {
    x: 0,
    y: 1,
    units: CROP_STEP_WITH_SHIFT,
    resize: false,
  });
  assertEquals(asked("ArrowRight", { ctrlKey: true }).resize, true);
  assertEquals(asked("ArrowUp", { metaKey: true, shiftKey: true }), {
    x: 0,
    y: -1,
    units: 10,
    resize: true,
  });
});

Deno.test("crop keys: only an arrow without Alt asks for a nudge", () => {
  for (const key of ["Enter", "Escape", "a", " ", "Tab", "z", ...PROTOTYPE_WORDS, ""]) {
    assertEquals(cropNudge(key, NONE), null, key);
  }
  assertEquals(cropNudge("ArrowLeft", { ...NONE, altKey: true }), null);
  assertEquals(cropNudge("arrowleft", NONE), null, "case matters");
});

Deno.test("crop keys: an arrow slides the crop by units over the picture's box", () => {
  const rect: ImageCrop = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  const right = nudgedCrop(rect, asked("ArrowRight"), PICTURE, LIMITS);
  assertAlmostEquals(right.x, 0.25 + 1 / 400, 1e-12);
  assertEquals([right.y, right.w, right.h], [0.25, 0.5, 0.5]);
  const down = nudgedCrop(rect, asked("ArrowDown", { shiftKey: true }), PICTURE, LIMITS);
  assertAlmostEquals(down.y, 0.25 + 10 / 200, 1e-12);
  assertEquals(down.x, 0.25);
});

Deno.test("crop keys: a slide stops at the picture's edge", () => {
  const edge: ImageCrop = { x: 0.5, y: 0.5, w: 0.5, h: 0.5 };
  assertEquals(nudgedCrop(edge, asked("ArrowRight"), PICTURE, LIMITS), edge);
  assertEquals(nudgedCrop(edge, asked("ArrowDown"), PICTURE, LIMITS), edge);
  const corner: ImageCrop = { x: 0, y: 0, w: 0.5, h: 0.5 };
  assertEquals(nudgedCrop(corner, asked("ArrowLeft"), PICTURE, LIMITS), corner);
  assertEquals(nudgedCrop(corner, asked("ArrowUp"), PICTURE, LIMITS), corner);
});

Deno.test("crop keys: Ctrl with an arrow grows or brings in the right and bottom sides", () => {
  const rect: ImageCrop = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
  const wider = nudgedCrop(
    rect,
    asked("ArrowRight", { ctrlKey: true, shiftKey: true }),
    PICTURE,
    LIMITS,
  );
  assertAlmostEquals(wider.w, 0.5 + 10 / 400, 1e-12);
  assertEquals([wider.x, wider.y, wider.h], [0.1, 0.1, 0.5]);
  const shorter = nudgedCrop(rect, asked("ArrowUp", { ctrlKey: true }), PICTURE, LIMITS);
  assertAlmostEquals(shorter.h, 0.5 - 1 / 200, 1e-12);
  assertEquals([shorter.x, shorter.y, shorter.w], [0.1, 0.1, 0.5]);
});

Deno.test("crop keys: a resize stops at the picture's edge and at the least size", () => {
  const whole = WHOLE_PICTURE;
  assertEquals(nudgedCrop(whole, asked("ArrowRight", { ctrlKey: true }), PICTURE, LIMITS), whole);
  const small: ImageCrop = { x: 0, y: 0, w: 0.05, h: 0.05 };
  assertEquals(nudgedCrop(small, asked("ArrowLeft", { ctrlKey: true }), PICTURE, LIMITS), small);
  assertEquals(nudgedCrop(small, asked("ArrowUp", { ctrlKey: true }), PICTURE, LIMITS), small);
});

Deno.test("crop keys: a preset's ratio is kept as the crop is resized", () => {
  const square: ImageCrop = { x: 0, y: 0.25, w: 0.25, h: 0.5 };
  // 100 by 100 board units on a 400 by 200 picture: a height to width of 0.5 over 0.25 is 2 shares.
  const ratio = 2;
  const grown = nudgedCrop(
    square,
    asked("ArrowRight", { ctrlKey: true, shiftKey: true }),
    PICTURE,
    {
      min: LIMITS.min,
      ratio,
    },
  );
  assertAlmostEquals(grown.h / grown.w, ratio, 1e-9);
  assert(grown.w > square.w, "wider");
});

Deno.test("crop keys: a picture with no size, or a number that is not finite, leaves the crop", () => {
  const rect: ImageCrop = { x: 0.2, y: 0.2, w: 0.3, h: 0.3 };
  const move = asked("ArrowRight");
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value) && value > 0) continue;
    assertEquals(nudgedCrop(rect, move, { w: value, h: 200 }, LIMITS), rect, `width ${value}`);
    assertEquals(nudgedCrop(rect, move, { w: 400, h: value }, LIMITS), rect, `height ${value}`);
    assertEquals(nudgedCrop(rect, { ...move, units: value }, PICTURE, LIMITS), rect, `${value}`);
  }
});

Deno.test("crop keys: held down, a thousand steps leave the crop whole and inside the picture", () => {
  let rect: ImageCrop = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
  const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
  for (let step = 0; step < 1000; step++) {
    const resize = step % 7 < 3;
    rect = nudgedCrop(
      rect,
      asked(keys[step % 4] ?? "ArrowLeft", { ctrlKey: resize, shiftKey: step % 5 === 0 }),
      PICTURE,
      LIMITS,
    );
    assert(rect.x >= 0 && rect.y >= 0, "inside at the start");
    assert(rect.x + rect.w <= 1 + 1e-9 && rect.y + rect.h <= 1 + 1e-9, "inside at the end");
    assert(rect.w >= LIMITS.min.w - 1e-9 && rect.h >= LIMITS.min.h - 1e-9, "no smaller than least");
  }
});
