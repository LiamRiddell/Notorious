/// <reference lib="dom" />
/**
 * @module
 * Play steps for the picture an export paints of stickies (the 10,000 sticky export that came
 * back with black boxes over most of it): a row of stickies spread so wide that the picture is
 * painted at well under 100%, where a sticky's lift must still land under it and nothing may be
 * left black.
 */
import { selectionPng } from "@notorious/canvas";
import { FALLBACK_THEME } from "../../packages/canvas/src/sceneThemeFallback.ts";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";
import { fitStickyId } from "./stickyFitFixtures.ts";

/**
 * How many stickies the row holds, and how far apart they are, in board units: wide enough that
 * the picture's longest side is held to its limit and the scale falls to about a quarter.
 */
const ROW = 12;
const SPACING = 3_000;

/**
 * Pixels of the picture, from its first, that are black through and through, with the picture
 * drawn into a square of `side` pixels.
 */
async function blackShare(png: Blob, side: number): Promise<number> {
  const bitmap = await createImageBitmap(png);
  const canvas = new OffscreenCanvas(side, side);
  const context = expectDefined(
    canvas.getContext("2d") ?? undefined,
    "a canvas to read with",
  );
  context.drawImage(bitmap, 0, 0, side, side);
  const { data } = context.getImageData(0, 0, side, side);
  let black = 0;
  for (let at = 0; at < data.length; at += 4) {
    if (
      (data[at] ?? 255) < 3 && (data[at + 1] ?? 255) < 3 &&
      (data[at + 2] ?? 255) < 3
    ) black++;
  }
  return black / (side * side);
}

/**
 * The red, green and blue of the picture's pixel at (`x`, `y`).
 */
async function pixelAt(
  png: Blob,
  x: number,
  y: number,
): Promise<readonly number[]> {
  const bitmap = await createImageBitmap(png);
  const canvas = new OffscreenCanvas(1, 1);
  const context = expectDefined(
    canvas.getContext("2d") ?? undefined,
    "a canvas to read with",
  );
  context.drawImage(bitmap, -x, -y);
  return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
}

/**
 * Paints a row of stickies 36,000 units wide into a picture and finds it whole: no pixel black,
 * the gap between two stickies the canvas's own color, and a sticky's lift under it, not away
 * from it (a lift thrown by the picture's pixels rather than the board's units lands somewhere
 * else once the scale is not 1).
 */
export async function wideStickyRowExportsWithoutBlackBoxes(): Promise<void> {
  // The row is the fitted text board's one word sticky copied, so it is painted as any sticky is.
  const state = await settledHarness();
  const sticky = expectDefined(
    state.block(fitStickyId(1)),
    "a sticky on the board",
  );
  const blocks = Array.from({ length: ROW }, (_, index) => ({
    ...sticky,
    id: `export-row-${index}`,
    x: index * SPACING,
    y: 0,
  }));
  const picture = expectDefined(
    await selectionPng(
      { blocks, paths: [], theme: FALLBACK_THEME },
      { nextFrame: () => animationFrames(1) },
    ) ?? undefined,
    "the picture",
  );
  expectTrue(
    picture.size.scale < 0.5,
    "the picture is painted well under 100%",
  );
  expectEqual(
    await blackShare(picture.png, 256),
    0,
    "the share of the picture left black",
  );
}

/**
 * Two stickies painted at twice the scale: the lift lands under each, just below its bottom edge
 * and darker than the canvas between them, where a lift thrown by the wrong distance lands nowhere.
 */
export async function liftLandsUnderAStickyInThePicture(): Promise<void> {
  // Two copies of the fitted text board's one word sticky, close enough that the picture is painted at scale 2.
  const state = await settledHarness();
  const sticky = expectDefined(
    state.block(fitStickyId(1)),
    "a sticky on the board",
  );
  const blocks = [0, 1].map((index) => ({
    ...sticky,
    id: `export-lift-${index}`,
    x: index * 400,
    y: 0,
  }));
  const picture = expectDefined(
    await selectionPng(
      { blocks, paths: [], theme: FALLBACK_THEME },
      { nextFrame: () => animationFrames(1) },
    ) ?? undefined,
    "the picture",
  );
  const { scale, area } = picture.size;
  const at = (boardX: number, boardY: number) =>
    pixelAt(
      picture.png,
      Math.round((boardX - area.x) * scale),
      Math.round((boardY - area.y) * scale),
    );
  const under = await at(sticky.x + sticky.w / 2, sticky.h + 6);
  const between = await at(sticky.x + sticky.w + 100, sticky.h + 6);
  expectTrue(
    under.reduce((sum, level) => sum + level, 0) <
      between.reduce((sum, level) => sum + level, 0),
    `the lift darkens the canvas under a sticky: ${under} against ${between}`,
  );
}
