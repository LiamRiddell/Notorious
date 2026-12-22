/// <reference lib="dom" />
/**
 * @module
 * Play steps for a block's text in a picture of the board (#1419), painted both ways: the default
 * sticky, the rectangle and the pink sticky are copied as a PNG with Ctrl+Shift+C, and each one's
 * card text is drawn again on a canvas exactly where the page lays it out (each character's box
 * from the page, its baseline at the font's ascent below that box's top). The rows each line's ink
 * covers in the picture and on the card agree within a board unit, and the picture's ink is the
 * color the card writes in, so a sticky's text in a picture is no longer 12 units higher or in
 * the amber tone's ink.
 */
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { PICTURE_TEXT_IDS } from "./pictureTextFixtures.ts";

/**
 * The picture's scale, two pixels a board unit, and the room round the blocks it shows.
 */
const SCALE = 2;
const PADDING = 16;

/**
 * How far in from a block's edges its text is looked for, in board units: past a sticky's padding
 * and border and a shape's outline.
 */
const LOOK_INSIDE = 15;

/**
 * A run of rows a line's ink covers, in pixels at the picture's scale from the block's top.
 */
interface InkBand {
  readonly top: number;
  readonly bottom: number;
}

/**
 * A 2D canvas `width` by `height`, failing the check where the page makes none.
 */
function canvasOf(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const canvas = new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
  return expectDefined(canvas.getContext("2d") ?? undefined, "a 2D canvas");
}

/**
 * How far one pixel's color is from another's: the channels' differences summed.
 */
function distance(pixels: ImageData, at: number, color: readonly number[]): number {
  return Math.abs((pixels.data[at] ?? 0) - (color[0] ?? 0)) +
    Math.abs((pixels.data[at + 1] ?? 0) - (color[1] ?? 0)) +
    Math.abs((pixels.data[at + 2] ?? 0) - (color[2] ?? 0));
}

/**
 * The color most pixels of `pixels` have: the block's own fill behind its text.
 */
function backgroundOf(pixels: ImageData): readonly number[] {
  const counts = new Map<number, number>();
  let best = 0;
  let most = -1;
  for (let at = 0; at < pixels.data.length; at += 4) {
    const packed = ((pixels.data[at] ?? 0) << 16) | ((pixels.data[at + 1] ?? 0) << 8) |
      (pixels.data[at + 2] ?? 0);
    const count = (counts.get(packed) ?? 0) + 1;
    counts.set(packed, count);
    if (count > most) {
      most = count;
      best = packed;
    }
  }
  return [(best >> 16) & 0xff, (best >> 8) & 0xff, best & 0xff];
}

/**
 * The ink of `pixels` on `background`: the color furthest from it, and the bands of rows holding a
 * pixel at least half as far, each band one line, `offset` pixels added to every row.
 */
function inkOf(
  pixels: ImageData,
  background: readonly number[],
  offset: number,
): { readonly color: readonly number[]; readonly bands: InkBand[] } {
  let furthest = 0;
  let color: readonly number[] = background;
  for (let at = 0; at < pixels.data.length; at += 4) {
    const far = distance(pixels, at, background);
    if (far > furthest) {
      furthest = far;
      color = [pixels.data[at] ?? 0, pixels.data[at + 1] ?? 0, pixels.data[at + 2] ?? 0];
    }
  }
  // A row is ink when a pixel in it is at least half as far from the fill as the ink is.
  const inked = (row: number) => {
    for (let column = 0; column < pixels.width; column++) {
      if (distance(pixels, (row * pixels.width + column) * 4, background) * 2 >= furthest) {
        return true;
      }
    }
    return false;
  };
  const bands: InkBand[] = [];
  for (let row = 0; row < pixels.height; row++) {
    if (!inked(row) || furthest === 0) continue;
    const last = bands.at(-1);
    // Rows a pixel or two apart are one line: a gap inside a glyph is not a new line.
    if (last !== undefined && row - last.bottom <= 2) {
      bands[bands.length - 1] = { ...last, bottom: row };
    } else bands.push({ top: row, bottom: row });
  }
  return {
    color,
    bands: bands.map((band) => ({ top: band.top + offset, bottom: band.bottom + offset })),
  };
}

/**
 * The part of a block the ink is looked for in, in pixels at the picture's scale from its top
 * left corner.
 */
function lookedAt(
  block: { readonly w: number; readonly h: number },
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  return {
    x: LOOK_INSIDE * SCALE,
    y: LOOK_INSIDE * SCALE,
    w: Math.max(1, (block.w - LOOK_INSIDE * 2) * SCALE),
    h: Math.max(1, (block.h - LOOK_INSIDE * 2) * SCALE),
  };
}

/**
 * The lines of the card text box `box` as the page lays them out, in board units from the block's
 * top left corner `origin`, the page drawing `zoom` pixels a unit: each line's text, where it
 * starts and its baseline, the font's `ascent` (in board units) below its characters' boxes' top.
 */
function cardLines(
  box: Element,
  origin: DOMRect,
  zoom: number,
  ascent: number,
): { readonly text: string; readonly x: number; readonly baseline: number }[] {
  const lines: { text: string; x: number; top: number }[] = [];
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    for (let at = 0; at < text.length; at++) {
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const rect = range.getBoundingClientRect();
      if (rect.height === 0) continue;
      const top = (rect.top - origin.top) / zoom;
      const last = lines.at(-1);
      // A character whose box starts a line height lower starts the next line.
      if (last === undefined || Math.abs(top - last.top) > 1) {
        lines.push({ text: text[at] ?? "", x: (rect.left - origin.left) / zoom, top });
      } else last.text += text[at] ?? "";
    }
  }
  return lines.map((line) => ({ text: line.text, x: line.x, baseline: line.top + ascent }));
}

/**
 * The card's text of block `id` drawn again where the page lays it out, at the picture's scale,
 * black on white, with the color the card writes in.
 */
function cardInk(
  state: HarnessState,
  id: string,
): { readonly bands: InkBand[]; readonly color: string } {
  const block = expectDefined(state.block(id), id);
  const root = expectDefined(
    document.querySelector(`[data-block="${CSS.escape(id)}"]`) ?? undefined,
    `${id}'s card`,
  );
  const box = expectDefined(
    root.querySelector("[data-sticky-text], [data-shape-text]") ?? undefined,
    `${id}'s text on its card`,
  );
  const origin = root.getBoundingClientRect();
  const zoom = origin.width / block.w;
  const style = getComputedStyle(box);
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const context = canvasOf(block.w * SCALE, block.h * SCALE);
  // The card's type size is in board units, the page scaling the whole card by the zoom.
  context.font = font;
  context.textBaseline = "alphabetic";
  const ascent = context.measureText("M").fontBoundingBoxAscent;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, block.w * SCALE, block.h * SCALE);
  context.fillStyle = "#000000";
  context.scale(SCALE, SCALE);
  for (const line of cardLines(box, origin, zoom, ascent)) {
    context.fillText(line.text, line.x, line.baseline);
  }
  const area = lookedAt(block);
  const pixels = context.getImageData(area.x, area.y, area.w, area.h);
  return { bands: inkOf(pixels, [255, 255, 255], area.y).bands, color: style.color };
}

/**
 * The ink of block `id` in `picture`, whose top left pixel is the board point `corner`.
 */
function pictureInk(
  state: HarnessState,
  id: string,
  picture: ImageBitmap,
  corner: { readonly x: number; readonly y: number },
): { readonly bands: InkBand[]; readonly color: readonly number[] } {
  const block = expectDefined(state.block(id), id);
  const context = canvasOf(picture.width, picture.height);
  context.drawImage(picture, 0, 0);
  const area = lookedAt(block);
  const pixels = context.getImageData(
    Math.round((block.x - corner.x) * SCALE) + area.x,
    Math.round((block.y - corner.y) * SCALE) + area.y,
    area.w,
    area.h,
  );
  return inkOf(pixels, backgroundOf(pixels), area.y);
}

/**
 * A CSS color as the page computes it (`rgb(r, g, b)`) as its three channels.
 */
function channels(color: string): readonly number[] {
  const match = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(color);
  return match === null ? [] : [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * The default sticky, the rectangle and the pink sticky copied as a picture (#1419): every line of
 * each one's text covers the rows its card's covers, within a board unit, in the card's ink.
 */
export async function pictureTextMatchesCards(): Promise<void> {
  const state = await settledHarness();
  const ids = [...PICTURE_TEXT_IDS];
  await waitUntil(
    () => ids.every((id) => document.querySelector(`[data-block="${CSS.escape(id)}"]`) !== null),
    "every card drawn",
  );
  await document.fonts.ready;
  state.select(ids);
  await animationFrames(2);
  await pressKey("C", { ctrlKey: true, shiftKey: true });
  await waitUntil(() => state.copiedImage() !== null, "the picture copied");
  const png = expectDefined(state.copiedImage() ?? undefined, "the PNG");
  const picture = await createImageBitmap(png);
  const blocks = ids.map((id) => expectDefined(state.block(id), id));
  const corner = {
    x: Math.min(...blocks.map((block) => block.x)) - PADDING,
    y: Math.min(...blocks.map((block) => block.y)) - PADDING,
  };
  for (const id of ids) {
    const card = cardInk(state, id);
    const painted = pictureInk(state, id, picture, corner);
    expectTrue(card.bands.length > 0, `${id}'s card text found`);
    expectEqual(painted.bands.length, card.bands.length, `${id}'s lines in the picture`);
    card.bands.forEach((band, index) => {
      const drawn = expectDefined(painted.bands[index], `${id}'s line ${index + 1}`);
      // A board unit is two of the picture's pixels.
      expectNear(drawn.top, band.top, SCALE, `${id}'s line ${index + 1} top, in pixels`);
      expectNear(drawn.bottom, band.bottom, SCALE, `${id}'s line ${index + 1} bottom, in pixels`);
    });
    const ink = channels(card.color);
    expectEqual(ink.length, 3, `${id}'s card ink ${card.color}`);
    ink.forEach((channel, index) => {
      expectNear(painted.color[index] ?? Number.NaN, channel, 40, `${id}'s ink channel ${index}`);
    });
  }
}
