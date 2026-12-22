/**
 * @module
 * Crop mode's preview (parity_09, ADR-0124): while a handle is dragged, the part drawn bright is
 * exactly the crop frame at every step. The bright copy of the picture is drawn at the picture's
 * full size inside the frame, never held to the frame's width by the page's base styles, which
 * left a band inside the frame dimmed as if it were cut away.
 */
import "./imagesStandIns.ts";
import { assert, assertEquals } from "@std/assert";
import type { Rect } from "@notorious/canvas";
import { cropOnScreen, cropPictureStyle } from "../src/cropMode.tsx";
import { CROP_HANDLES, dragHandle, minimumCrop, WHOLE_PICTURE } from "../src/cropGeometry.ts";

/**
 * A 400 by 300 picture, drawn 320 by 240 on screen with its corner at (870, 100).
 */
const PICTURE = { asset: `${"ab".repeat(32)}.png`, width: 400, height: 300 };
const BOX: Rect = { x: 870, y: 100, w: 320, h: 240 };

/**
 * The part of the screen the bright copy shows: the frame it is clipped to, met with the picture
 * as its style draws it, the style's width read as a page with `max-width: 100%` on every picture
 * would cap it, unless the style lifts the cap.
 */
function brightArea(kept: Rect): Rect {
  const style = cropPictureStyle(BOX, BOX.x - kept.x, BOX.y - kept.y, 1);
  const width = Number(style.width);
  const height = Number(style.height);
  const shownWidth = style.maxWidth === "none" ? width : Math.min(width, kept.w);
  const shownHeight = style.maxHeight === "none" ? height : Math.min(height, kept.h);
  const left = kept.x + Number(style.left);
  const top = kept.y + Number(style.top);
  const right = Math.min(kept.x + kept.w, left + shownWidth);
  const bottom = Math.min(kept.y + kept.h, top + shownHeight);
  const x = Math.max(kept.x, left);
  const y = Math.max(kept.y, top);
  return { x, y, w: right - x, h: bottom - y };
}

/**
 * Whether two screen rectangles are the same, to a hundredth of a pixel.
 */
function sameRect(one: Rect, other: Rect): boolean {
  return Math.abs(one.x - other.x) < 0.01 && Math.abs(one.y - other.y) < 0.01 &&
    Math.abs(one.w - other.w) < 0.01 && Math.abs(one.h - other.h) < 0.01;
}

Deno.test("crop preview: the bright area is the crop frame at every step of every handle's drag", () => {
  const min = minimumCrop(PICTURE, BOX);
  for (const handle of CROP_HANDLES) {
    // Each handle dragged inward 90 pixels in ten steps, as the pointer moves.
    const inward = {
      x: handle.includes("w") ? 1 : handle.includes("e") ? -1 : 0,
      y: handle.includes("n") ? 1 : handle.includes("s") ? -1 : 0,
    };
    for (let step = 1; step <= 10; step++) {
      const travel = 9 * step;
      const delta = { x: inward.x * travel / BOX.w, y: inward.y * travel / BOX.h };
      const kept = cropOnScreen(BOX, dragHandle(WHOLE_PICTURE, handle, delta, min, null));
      const bright = brightArea(kept);
      assert(sameRect(bright, kept), `${handle} at ${travel}px: ${JSON.stringify(bright)}`);
    }
  }
});

Deno.test("crop preview: the issue's drag, the start edge 90 pixels in, shows its whole frame bright", () => {
  const rect = dragHandle(
    WHOLE_PICTURE,
    "w",
    { x: 90 / BOX.w, y: 0 },
    minimumCrop(PICTURE, BOX),
    null,
  );
  const kept = cropOnScreen(BOX, rect);
  assertEquals(kept.x, 960);
  assertEquals(kept.w, 230);
  assert(sameRect(brightArea(kept), kept), "the band at the frame's end edge is bright too");
});

Deno.test("crop preview: the picture's copy is never capped to its holder, at any size", () => {
  for (const box of [BOX, { x: 0, y: 0, w: 1, h: 1 }, { x: -5e6, y: 5e6, w: 1e7, h: 3 }]) {
    const style = cropPictureStyle(box, 0, 0, 0.4);
    assertEquals(style.maxWidth, "none");
    assertEquals(style.maxHeight, "none");
    assertEquals(style.width, box.w);
    assertEquals(style.height, box.h);
    assertEquals(style.opacity, 0.4);
  }
});
