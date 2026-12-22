/// <reference lib="dom" />
/**
 * @module
 * The selection's resize handle and the chat's halo hold their size on screen at 25%, 34%, 36%,
 * 100% and 400% (#3615, design philosophy: anything on the board that is about a block holds its
 * size at every zoom). Both are drawn on the scene's overlay canvas, so they have no element to
 * measure: each play puts the block's corner at one place on the screen at each zoom, waits for the
 * overlay frame of that camera, reads the alpha the overlay drew there (`overlayReadings.ts`), and
 * hands the readings to `expectHeldReadings`, which names the zoom that moved a part that scales
 * with it. The handle is also held to its own token, `--handle-size`.
 */
import { boardToScreen } from "@notorious/canvas";
import { expectDefined, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectHeldReadings, HELD_SIZE_ZOOMS, type SizeReading } from "./heldSize.ts";
import { handleOnScreen } from "./handleOnScreen.ts";
import type { HarnessState } from "./harnessState.ts";
import { type AlphaAt, discDiameter, ringWidth } from "./overlayReadings.ts";

/**
 * The zooms read, from the smallest up so a play ends on the 400% camera.
 */
const ZOOMS: readonly number[] = [...HELD_SIZE_ZOOMS].sort(
  (smaller, larger) => smaller - larger,
);

/**
 * Where the block's bottom right corner is put on the canvas at every zoom, clear of the board's
 * edges, the chrome and the edge scroll's zone.
 */
const CORNER = { x: 620, y: 420 };

/**
 * The most a reading of either part may change between zooms, in CSS pixels: none. A handle of 11
 * pixels and a halo of 4 or 5 are small enough that a pixel of drift is a part that is changing.
 */
const HELD_TOLERANCE = 0;

/**
 * The most the handle's measured diameter may differ from its token, in CSS pixels. The hover size
 * is 2 pixels larger than the resting one, so a handle drawn in its hover size is refused.
 */
const TOKEN_TOLERANCE = 1;

/**
 * The overlay canvas's alpha at a point of the canvas, in CSS pixels, from 0 to 255.
 */
function overlayAlphaReader(overlay: HTMLCanvasElement): AlphaAt {
  const context = overlay.getContext("2d");
  const scale = overlay.clientWidth > 0 ? overlay.width / overlay.clientWidth : 1;
  return (x, y) =>
    context?.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data[3] ?? 0;
}

/**
 * The scene's overlay canvas, or a failed check.
 */
function overlayCanvas(): HTMLCanvasElement {
  const found = document.querySelector('canvas[data-layer="overlay"]');
  return expectDefined(
    found instanceof HTMLCanvasElement ? found : undefined,
    "the overlay canvas",
  );
}

/**
 * Puts block `id`'s bottom right corner at `CORNER` on the canvas at `zoom`, and waits until the
 * overlay frame the scene last drew is the one of that camera, so a frame left from the zoom before
 * is never read.
 */
async function cornerAt(state: HarnessState, id: string, zoom: number): Promise<void> {
  const block = expectDefined(state.block(id), id);
  state.setCamera({
    x: block.x + block.w - CORNER.x / zoom,
    y: block.y + block.h - CORNER.y / zoom,
    zoom,
  });
  await waitUntil(
    () => Math.abs((state.overlay()?.camera.zoom ?? 0) - zoom) < 1e-9,
    `the overlay drawn at ${zoom * 100}%`,
  );
  await animationFrames(6);
}

/**
 * The size of the resize handle token, `--handle-size`, in CSS pixels, or a failed check when the
 * page does not define it.
 */
function handleSizeToken(): number {
  const token = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--handle-size"),
  );
  if (!Number.isFinite(token)) throw new StoryCheckError("the page defines --handle-size");
  return token;
}

/**
 * The resize handle's size at each of the five zooms: the diameter of the disc drawn at the center
 * the scene gives the bottom right handle (`se`) of block `id`, which is selected, read from the
 * overlay's pixels as its width and height. It must be the token's size at each zoom and the same
 * at all of them.
 */
export async function handleHoldsItsSize(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(2);
  const token = handleSizeToken();
  const readings: SizeReading[] = [];
  for (const zoom of ZOOMS) {
    await cornerAt(state, id, zoom);
    await waitUntil(
      () => (state.overlay()?.handles.length ?? 0) > 0,
      `the handles at ${zoom * 100}%`,
    );
    const center = handleOnScreen(state, "se");
    const size = discDiameter(overlayAlphaReader(overlayCanvas()), center.x, center.y);
    expectTrue(
      Math.abs(size - token) <= TOKEN_TOLERANCE,
      `the handle is ${size} px across at ${zoom * 100}%, its token ${token}`,
    );
    readings.push({ zoom, width: size, height: size, layout: "" });
  }
  expectHeldReadings(`the resize handle of ${id}`, readings, HELD_TOLERANCE);
}

/**
 * The halo's width at each of the five zooms: how many pixels of the overlay are drawn straight out
 * from the first block's right edge, a little above its bottom corner (at 400% the middle of the
 * edge is off screen), read from the pixels. The first block of the board is highlighted and the
 * play waits until the halo is whole.
 */
export async function haloHoldsItsWidth(): Promise<void> {
  const state = await settledHarness();
  const id = expectDefined(state.blocks()[0], "a block").id;
  expectTrue(state.scene().chat.highlight([id], "assistant"), "the highlight accepted");
  await waitUntil(() => state.overlay()?.halo?.alpha === 1, "the halo whole");
  const readings: SizeReading[] = [];
  for (const zoom of ZOOMS) {
    await cornerAt(state, id, zoom);
    const halo = expectDefined(state.overlay()?.halo ?? undefined, `the halo at ${zoom * 100}%`);
    expectTrue(halo.alpha === 1, `the halo whole at ${zoom * 100}%`);
    const box = expectDefined(halo.rects[0], "the halo's box");
    const corner = boardToScreen(state.camera(), { x: box.x + box.w, y: box.y + box.h });
    const row = corner.y - Math.min((box.h * zoom) / 2, 30);
    const width = ringWidth(overlayAlphaReader(overlayCanvas()), corner.x, row);
    expectTrue(width > 0, `the halo is drawn at ${zoom * 100}%`);
    readings.push({ zoom, width, height: width, layout: "" });
  }
  expectHeldReadings("the highlight's halo", readings, HELD_TOLERANCE);
}
