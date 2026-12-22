/**
 * @module
 * A placeholder's words stay inside its box (#3025): a strip too narrow for two characters draws
 * none, a line that fits is drawn whole, a longer one is cut at the room with an ellipsis, the
 * widths used never fall short of what the typeface draws (a line cut to a room measures within
 * it, capitals, the widest letters, full width characters and emoji included), and nothing the box
 * is handed (no width, no size, hostile text, a million characters) breaks it.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { FALLBACK_THEME, type SceneBlock } from "@notorious/canvas/plugin";
import { characterWidth, fitPlaceholderWords } from "../src/imagePlaceholderFit.ts";
import { placeholderLayout } from "../src/placeholderLayout.ts";
import { IMAGE_DRAWING } from "../src/imageDrawing.ts";

const PADDING = 16;
const SIZE = 13;

/**
 * How wide a line is drawn, by the widths the fit holds each character to.
 */
function measured(words: string): number {
  return [...words].reduce((total, character) => total + characterWidth(character) * SIZE, 0);
}

Deno.test("placeholder fit: a strip with no room for two characters draws no words", () => {
  for (const width of [0, 6, 18, 32, 34, 40]) {
    assertEquals(
      fitPlaceholderWords("This picture can't be shown", width, PADDING, SIZE),
      "",
      `${width}`,
    );
  }
});

Deno.test("placeholder fit: a line that fits is whole, a longer one is cut with an ellipsis inside the room", () => {
  const failed = "This picture can't be shown";
  assertEquals(fitPlaceholderWords(failed, 240, PADDING, SIZE), failed);
  assertEquals(fitPlaceholderWords("Image", 120, PADDING, SIZE), "Image");
  const cut = fitPlaceholderWords(failed, 120, PADDING, SIZE);
  assert(cut.endsWith("\u2026") && cut.length < failed.length, cut);
  assert(failed.startsWith(cut.slice(0, -1)), "the cut keeps the line's own start");
  assert(measured(cut) <= 120 - PADDING * 2, `${cut} is ${measured(cut)} wide`);
});

Deno.test("placeholder fit: a cut line measures inside its room for any mix of letters, capitals, full width characters and emoji", () => {
  const pools = [
    "abcdefghijklmnopqrstuvwxyz",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "mwMWQ@%&",
    "iijjll...,,::;;''!!||",
    "\u6F22\u5B57\u304B\u306A\u30AB\u30CA\uD55C\uAE00",
    "\u{1F680}\u{1F44D}\u{1F9D1}\u200D\u{1F680}",
    "0123456789 -_/",
    "\u05E9\u05DC\u05D5\u05DD \u0627\u0644\u0639\u0631\u0628\u064A\u0629",
  ];
  // A fixed seed, so a failure is the same every run.
  let seed = 7;
  const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  // Four hundred lines of mixed length and width, each cut to a box of mixed width.
  for (let run = 0; run < 400; run++) {
    const pool = [...(pools[Math.floor(next() * pools.length)] ?? "ab")];
    const line = Array.from(
      { length: 1 + Math.floor(next() * 120) },
      () => pool[Math.floor(next() * pool.length)] ?? "a",
    ).join("");
    const width = 30 + Math.floor(next() * 600);
    const fitted = fitPlaceholderWords(line, width, PADDING, SIZE);
    assert(
      measured(fitted) <= Math.max(0, width - PADDING * 2) + 1e-9,
      `${line} in ${width}: ${fitted}`,
    );
    assert(!/[\uD800-\uDBFF]$/.test(fitted), "no half of a surrogate pair");
  }
});

Deno.test("hostile: no width, no size, empty and enormous text, prototype words and odd characters", () => {
  for (const width of [Number.NaN, -1, 0, Infinity, -Infinity]) {
    assertEquals(fitPlaceholderWords("Image", width, PADDING, SIZE), "", `${width}`);
  }
  for (const size of [0, -13, Number.NaN, Infinity]) {
    assertEquals(fitPlaceholderWords("Image", 400, PADDING, size), "", `${size}`);
  }
  assertEquals(fitPlaceholderWords("", 400, PADDING, SIZE), "");
  const started = performance.now();
  const huge = fitPlaceholderWords("w".repeat(1_000_000), 400, PADDING, SIZE);
  assertFasterThan(
    performance.now() - started,
    500,
    "a million characters cost no more than a few",
  );
  assert(measured(huge) <= 400 - PADDING * 2);
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    const fitted = fitPlaceholderWords(word, 200, PADDING, SIZE);
    assert(measured(fitted) <= 200 - PADDING * 2, `${word.slice(0, 20)}`);
  }
  // Direction marks and look-alike letters are characters like any other: kept when they fit.
  assertEquals(fitPlaceholderWords("\u202Eevil", 200, PADDING, SIZE), "\u202Eevil");
  assertEquals(fitPlaceholderWords("\u0430dmin", 200, PADDING, SIZE), "\u0430dmin");
});

Deno.test("image placeholder: the strip and the failed card beside it never draw words outside their boxes (#3025)", () => {
  const block = (w: number, state: "failed" | "missing"): SceneBlock => ({
    id: "i",
    kind: "image",
    x: 0,
    y: 0,
    w,
    h: 320,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    picture: { state, bitmap: null, url: null, color: null },
  });
  // A strip about 6 pixels wide on screen at 34% is 16 board units: no words.
  assertEquals(IMAGE_DRAWING.textLook(block(16, "failed"), FALLBACK_THEME).title, null);
  assertEquals(
    IMAGE_DRAWING.textLook(block(100, "missing"), FALLBACK_THEME).title?.text !== undefined,
    true,
  );
  for (const w of [16, 40, 90, 140, 240, 600]) {
    for (const state of ["failed", "missing"] as const) {
      const title = IMAGE_DRAWING.textLook(block(w, state), FALLBACK_THEME).title;
      if (title === null) continue;
      // Centered: the words lie inside the box's edge and padding on both sides.
      const { padding } = placeholderLayout(w, 320);
      assert(
        title.x - measured(title.text) / 2 >= 1 + padding - 1e-9 &&
          title.x + measured(title.text) / 2 <= w - 1 - padding + 1e-9,
        `${state} in ${w}: ${title.text} is ${measured(title.text)} wide`,
      );
    }
  }
});
