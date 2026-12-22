/**
 * @module
 * The ink a palette colored stroke is drawn in (#3404): a hue is its fill when that stands out from
 * the board, else the fill with its lightness moved and its hue kept, a neutral takes its fill or
 * its ink, and anything that is no color draws the fill. Hostile: look-alike digits, other types,
 * prototype names, opacities outside the range.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { contrastRatio, PEN_INK_CONTRAST, penInkColor } from "../module.ts";

const LIGHT_BOARD = "#fbfbfa";
const DARK_BOARD = "#101012";

/**
 * The hue of a color in degrees, 0 to 360.
 */
function hueOf(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) =>
    Number.parseInt(hex.slice(at, at + 2), 16) / 255
  );
  const high = Math.max(red, green, blue);
  const span = high - Math.min(red, green, blue);
  if (high === red) return (((green - blue) / span + 6) % 6) * 60;
  return high === green ? ((blue - red) / span + 2) * 60 : ((red - green) / span + 4) * 60;
}

Deno.test("penInkColor: a fill that already stands out is drawn as it is", () => {
  assertEquals(penInkColor("#1f6b3d", "#ffffff", LIGHT_BOARD), "#1f6b3d");
  assertEquals(penInkColor("#9cbaf3", "#0a1530", DARK_BOARD), "#9cbaf3");
});

Deno.test("penInkColor: a pale hue gets darker on a light board and a deep one lighter on a dark board, its hue kept", () => {
  const light = penInkColor("#78aff7", "#0a1f40", LIGHT_BOARD);
  assert(contrastRatio(light, LIGHT_BOARD) >= PEN_INK_CONTRAST, light);
  assert(Math.abs(hueOf(light) - hueOf("#78aff7")) < 4, `${light} is not the same blue`);
  const dark = penInkColor("#1d3f73", "#c7defc", DARK_BOARD);
  assert(contrastRatio(dark, DARK_BOARD) >= PEN_INK_CONTRAST, dark);
  assert(Math.abs(hueOf(dark) - hueOf("#1d3f73")) < 4, `${dark} is not the same blue`);
  // A yellow stays a yellow, never khaki: red above green above blue.
  const yellow = penInkColor("#ffdc5c", "#4a3800", LIGHT_BOARD);
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) =>
    Number.parseInt(yellow.slice(at, at + 2), 16)
  );
  assert(red >= green && green > blue * 2, `${yellow} is not yellow`);
});

Deno.test("penInkColor: a wash is asked for less contrast on a light board than a pen", () => {
  const pen = penInkColor("#ffdc5c", "#4a3800", LIGHT_BOARD, 1);
  assert(pen !== "#ffdc5c", "a yellow pen is darkened to show");
  // The highlighter's bright yellow is drawn as it is on a light board.
  assertEquals(penInkColor("#ffdc5c", "#4a3800", LIGHT_BOARD, 0.35), "#ffdc5c");
  // On a dark board a wash is asked for as much as a pen.
  const dark = penInkColor("#574414", "#ffe7a3", DARK_BOARD, 0.35);
  assert(contrastRatio(dark, DARK_BOARD) >= PEN_INK_CONTRAST, dark);
  // An opacity outside the range, or none, is held to its ends.
  assertEquals(
    penInkColor("#ffdc5c", "#4a3800", LIGHT_BOARD, 0.01),
    penInkColor("#ffdc5c", "#4a3800", LIGHT_BOARD, 0.25),
  );
  assertEquals(
    penInkColor("#ffdc5c", "#4a3800", LIGHT_BOARD, Number.NaN),
    penInkColor("#ffdc5c", "#4a3800", LIGHT_BOARD, 1),
  );
});

Deno.test("penInkColor: a neutral takes its fill or its ink, whichever stands out more", () => {
  assertEquals(penInkColor("#151517", "#f4f4f1", DARK_BOARD), "#f4f4f1");
  assertEquals(penInkColor("#1c1c1e", "#ffffff", LIGHT_BOARD), "#1c1c1e");
  assertEquals(penInkColor("#ffffff", "#0a0a0a", LIGHT_BOARD), "#0a0a0a");
});

Deno.test("penInkColor: anything that is no color draws the fill as given", () => {
  for (const bad of ["", "blue", "#12345", "#12345g", "#１２３４５６", ...PROTOTYPE_WORDS]) {
    assertEquals(penInkColor(bad, "#ffffff", LIGHT_BOARD), bad, bad);
    assertEquals(penInkColor("#78aff7", bad, LIGHT_BOARD), "#78aff7", bad);
    assertEquals(penInkColor("#78aff7", "#0a1f40", bad), "#78aff7", bad);
  }
});

Deno.test("penInkColor: where no lightness reaches the contrast it falls back to the fill or the ink that stands out more", () => {
  // A mid gray board: a pale fill can only be lightened, and white is under 3 to 1 on it.
  const board = "#a8a8a8";
  assert(contrastRatio("#ffffff", board) < PEN_INK_CONTRAST, "white cannot reach it");
  assertEquals(penInkColor("#ffe9a0", "#4a3800", board), "#4a3800");
});

Deno.test("penInkColor: ten thousand distinct strokes cost little, and a repeat is answered from memory", () => {
  const colors = ["#78aff7", "#f78a82", "#8fd6a4", "#ffdc5c", "#bfaaf7", "#94e2e8"];
  const start = performance.now();
  for (let index = 0; index < 10_000; index++) {
    // Distinct fills, boards and opacities, so no call is a repeat.
    const fill = `#${(0x400000 + index * 37).toString(16).padStart(6, "0")}`;
    penInkColor(
      fill,
      "#0a1f40",
      index % 2 === 0 ? LIGHT_BOARD : DARK_BOARD,
      0.3 + (index % 7) / 10,
    );
  }
  const distinct = performance.now() - start;
  const again = performance.now();
  for (let index = 0; index < 10_000; index++) {
    penInkColor(colors[index % colors.length] ?? "#000000", "#0a1f40", LIGHT_BOARD, 1);
  }
  const repeats = performance.now() - again;
  // Loose bounds that a loaded machine meets; the uncached search is far past them.
  assert(distinct < 1500, `10,000 distinct strokes took ${distinct.toFixed(0)} ms`);
  assert(repeats < distinct, `10,000 repeats took ${repeats.toFixed(0)} ms`);
});
