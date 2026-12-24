/**
 * @module
 * Tests reading the dimming from pictures (#4159, #3879): a strip left bright is found wherever it
 * is, and pictures that cannot answer are refused rather than passed.
 */
import { assertEquals, assertThrows } from "@std/assert";
import type { Picture } from "../../../tools/smoke/pictureFile.ts";
import { undimmedRowsOf } from "../dimming.ts";
import { ScenarioError } from "../gherkin.ts";

const CARD = { x: 10, y: 5, width: 80, height: 20 };

/**
 * A picture 100 by 30 with each pixel's gray from `gray`.
 */
function pictureOf(gray: (x: number, y: number) => number, step = 1): Picture {
  const [width, height] = [100, 30];
  const pixels = new Uint8Array(width * height * 4);
  for (let at = 0; at < width * height; at++) {
    pixels.fill(gray(at % width, Math.floor(at / width)), at * 4, at * 4 + 3);
  }
  return { width, height, step, keptWidth: width, keptHeight: height, pixels };
}

const BRIGHT = pictureOf(() => 250);

Deno.test("a card dimmed from edge to edge has no row left bright", () => {
  const after = pictureOf((_x, y) => y >= 5 && y < 25 ? 150 : 250);
  assertEquals(undimmedRowsOf(BRIGHT, after, CARD), []);
});

Deno.test("a strip left bright at the top, the bottom or one side is found", () => {
  const top = pictureOf((_x, y) => y >= 7 ? 150 : 250);
  assertEquals(undimmedRowsOf(BRIGHT, top, CARD), [0, 1]);
  const bottom = pictureOf((_x, y) => y < 24 ? 150 : 250);
  assertEquals(undimmedRowsOf(BRIGHT, bottom, CARD), [19]);
  const side = pictureOf((x) => x < 50 ? 150 : 250);
  assertEquals(undimmedRowsOf(BRIGHT, side, CARD).length, 20);
});

Deno.test("a page that did not change, or was black, is not dimmed", () => {
  assertEquals(undimmedRowsOf(BRIGHT, BRIGHT, CARD).length, 20);
  const black = pictureOf(() => 0);
  assertEquals(undimmedRowsOf(black, black, CARD).length, 20);
});

Deno.test("pictures that do not show the whole card at full size are refused", () => {
  const refused = (before: Picture, after: Picture, card: typeof CARD) =>
    assertThrows(() => undimmedRowsOf(before, after, card), ScenarioError, "whole card");
  refused(BRIGHT, BRIGHT, { ...CARD, y: 15 });
  refused(BRIGHT, BRIGHT, { ...CARD, x: -1 });
  refused(BRIGHT, BRIGHT, { ...CARD, height: 0 });
  refused(BRIGHT, BRIGHT, { ...CARD, width: 40 });
  refused(BRIGHT, BRIGHT, { ...CARD, x: Number.NaN });
  refused(pictureOf(() => 250, 2), BRIGHT, CARD);
});
