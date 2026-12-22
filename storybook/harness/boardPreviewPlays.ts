/// <reference lib="dom" />
/**
 * @module
 * Play steps for the board's cached preview picture (#160): it is drawn at its place, takes no
 * pointer events and is hidden from assistive technology; it is transparent once fading; with
 * none, nothing is drawn; the Loading pill stays readable over it; and a painted picture holds
 * the notes' results (#1227).
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { DURATION } from "@notorious/ui/motion";
import { waitUntil } from "./editSteps.ts";
import { paintPacking, shownTheme } from "./paintedPreviewStory.tsx";

/**
 * The picture's element, once it is drawn.
 */
async function picture(state: "shown" | "fading"): Promise<HTMLElement> {
  await waitUntil(
    () => document.querySelector(`[data-board-preview="${state}"]`) !== null,
    `the ${state} picture`,
  );
  return expectDefined(
    document.querySelector<HTMLElement>(`[data-board-preview="${state}"]`) ??
      undefined,
    "the picture",
  );
}

/**
 * The picture is drawn over the canvas, and the board can be panned through it.
 */
export async function pictureIsInert(): Promise<void> {
  const image = await picture("shown");
  expectEqual(
    image.getAttribute("aria-hidden"),
    "true",
    "it is hidden from assistive technology",
  );
  expectEqual(image.getAttribute("alt"), "", "it has no text of its own");
  expectEqual(
    getComputedStyle(image).pointerEvents,
    "none",
    "it takes no pointer events",
  );
  expectEqual(
    getComputedStyle(image).opacity,
    "1",
    "it is opaque while it shows",
  );
  expectEqual(image.style.width, "640px", "it is drawn at its placement");
}

/**
 * Fading, the picture is transparent, and its fade is `duration-swap`.
 */
export async function pictureFades(): Promise<void> {
  const image = await picture("fading");
  await waitUntil(
    () => getComputedStyle(image).opacity === "0",
    "the fade to finish",
  );
  // Every exit takes `duration-swap` (design specification motion tokens, `duration-swap` 160 ms).
  expectEqual(
    image.style.transitionDuration,
    `${DURATION["duration-swap"]}ms`,
    "the fade takes duration-swap",
  );
}

/**
 * With no preview, nothing is drawn.
 */
export async function nothingWithoutPreview(): Promise<void> {
  await waitUntil(
    () => document.querySelector("[data-story-canvas]") !== null,
    "the canvas",
  );
  expectEqual(
    document.querySelector("[data-board-preview]"),
    null,
    "no picture is drawn",
  );
}

/**
 * The Loading pill is drawn over the picture, readable.
 */
export async function pillOverPicture(): Promise<void> {
  const image = await picture("shown");
  await waitUntil(
    () => document.querySelector('[data-board-loading="loading"]') !== null,
    "the pill",
  );
  const pill = expectDefined(
    document.querySelector<HTMLElement>('[data-board-loading="loading"]') ??
      undefined,
    "the pill",
  );
  // The pill sits in a banner slot that owns its layer, so which is over is read from what the page
  // stacks at the pill's middle, topmost first: the pill's own box before the picture.
  const box = pill.getBoundingClientRect();
  const stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  const pillAt = stack.findIndex((element) => pill.contains(element));
  const imageAt = stack.indexOf(image);
  expectTrue(pillAt !== -1 && (imageAt === -1 || pillAt < imageAt), "the pill is over the picture");
  expectTrue((pill.textContent ?? "").includes("Loading"), "it says Loading");
}

/**
 * How many pixels of `png` are within a small distance of `color` (0xRRGGBB), as the page decodes
 * the picture.
 */
async function pixelsNear(png: Blob, color: number): Promise<number> {
  const bitmap = await createImageBitmap(png);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = expectDefined(canvas.getContext("2d") ?? undefined, "a 2D context");
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  const [red, green, blue] = [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
  let near = 0;
  for (let at = 0; at + 3 < data.length; at += 4) {
    const distance = Math.abs((data[at] ?? 0) - red) + Math.abs((data[at + 1] ?? 0) - green) +
      Math.abs((data[at + 2] ?? 0) - blue);
    if (distance <= 48) near++;
  }
  return near;
}

/**
 * The painted preview is shown, and it holds the note's results: their color is in its pixels,
 * which a picture painted without the board's results has none of (#1227).
 */
export async function paintedHoldsResults(): Promise<void> {
  const image = await picture("shown");
  await waitUntil(() => image instanceof HTMLImageElement && image.complete, "the picture");
  const result = shownTheme().result;
  const shown = await (await fetch(image.getAttribute("src") ?? "")).blob();
  const withResults = await pixelsNear(shown, result);
  expectTrue(withResults >= 20, `the results are painted (${withResults} pixels)`);
  const without = expectDefined(await paintPacking(false) ?? undefined, "the plain picture");
  const plain = await pixelsNear(without, result);
  expectTrue(plain < withResults / 4, `without results there are few (${plain} pixels)`);
  expectEqual(image.style.width, "592px", "the picture is drawn at its size");
}
