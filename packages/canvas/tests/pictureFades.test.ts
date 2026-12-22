/**
 * @module
 * The fade-in of an image's picture (#160, ADR-0265): which arrivals fade (a picture reaching an
 * image already on the board, and only that), `fadeAlpha` easing from clear to whole over
 * `FADE_MS` and held to its ends, and `PictureFades` keeping the fades under way, ending them
 * after `FADE_MS`, and refusing past `MOST_FADING`. Boundary: the first and last moment of a fade.
 * Hostile: a clock that is not a number or steps back, ids named like inherited properties,
 * thousands of pictures arriving at once.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  FADE_MS,
  fadeAlpha,
  MOST_FADING,
  PictureFades,
  picturesFade,
} from "../src/pictureFades.ts";
import { LOADING_PICTURE, type ScenePicture } from "../src/pictureLook.ts";

const BITMAP = await createImageBitmap(new ImageData(1, 1));
const READY: ScenePicture = { state: "ready", bitmap: BITMAP, url: "blob:x", color: 0x123456 };

Deno.test("picture fades: only a picture arriving for an image on the board fades", () => {
  assertEquals(FADE_MS, 160, "duration-swap");
  assert(picturesFade(LOADING_PICTURE, READY));
  assert(picturesFade(undefined, READY));
  assert(picturesFade({ ...LOADING_PICTURE, state: "missing" }, READY));
  assert(picturesFade({ ...LOADING_PICTURE, state: "failed" }, READY));
  // Already showing: a new copy of the same picture, or one that stays ready, does not fade.
  assert(!picturesFade(READY, { ...READY, color: 1 }));
  assert(!picturesFade(READY, READY));
  // Nothing arrived.
  assert(!picturesFade(LOADING_PICTURE, LOADING_PICTURE));
  assert(!picturesFade(LOADING_PICTURE, undefined));
  assert(!picturesFade(READY, LOADING_PICTURE));
  // Ready but with no decoded copy is still a placeholder.
  assert(!picturesFade(LOADING_PICTURE, { ...READY, bitmap: null }));
});

Deno.test("picture fades: the opacity runs from clear to whole over duration-swap", () => {
  assertEquals([fadeAlpha(0), fadeAlpha(FADE_MS)], [0, 1]);
  // On ease-standard, the picture is past the straight line at the middle.
  assert(fadeAlpha(FADE_MS / 2) > 0.5, "ease-standard leads at the middle");
  let before = 0;
  for (let step = 1; step <= 20; step++) {
    const alpha = fadeAlpha((FADE_MS * step) / 20);
    assert(alpha >= before, "it never steps back");
    before = alpha;
  }
  // A clock that steps back is held clear; a late one shows the picture whole.
  assertEquals([fadeAlpha(-5), fadeAlpha(10_000)], [0, 1]);
  assertEquals(fadeAlpha(Number.NaN), 1);
  for (const value of NUMERIC_EDGES) {
    const alpha = fadeAlpha(value);
    assert(alpha >= 0 && alpha <= 1, String(value));
  }
});

Deno.test("picture fades: a fade starts at a time, runs and ends after FADE_MS", () => {
  const fades = new PictureFades();
  assertEquals(fades.alphaOf("a", 0), 1, "a block that does not fade is whole");
  assert(fades.start("a", 1_000));
  assertEquals(fades.size, 1);
  assertEquals(fades.alphaOf("a", 1_000), 0);
  assertAlmostEquals(fades.alphaOf("a", 1_000 + FADE_MS / 2), fadeAlpha(FADE_MS / 2));
  assertEquals(fades.step(1_100), { fading: ["a"], done: [] });
  assertEquals(fades.step(1_000 + FADE_MS), { fading: [], done: ["a"] });
  assertEquals(fades.size, 0);
  assertEquals(fades.alphaOf("a", 1_200), 1, "once over, the picture is whole");
});

Deno.test("picture fades: a fade can be dropped, restarted and cleared", () => {
  const fades = new PictureFades();
  fades.start("a", 0);
  fades.start("b", 0);
  assert(fades.drop("a"));
  assert(!fades.drop("a"));
  fades.start("b", 100);
  assertAlmostEquals(fades.alphaOf("b", 100), 0, 1e-9);
  fades.clear();
  assertEquals(fades.size, 0);
});

Deno.test("picture fades: hostile: a clock that is not a number starts nothing and ends all", () => {
  const fades = new PictureFades();
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(fades.start("a", value), false, String(value));
  }
  assertEquals(fades.size, 0);
  fades.start("a", 0);
  // A step on a broken clock lands the fade whole rather than leaving it for ever.
  assertEquals(fades.step(Number.NaN), { fading: [], done: ["a"] });
  // A clock that stepped back draws the picture clear, never past whole.
  fades.start("b", 5_000);
  assertEquals(fades.alphaOf("b", 0), 0);
});

Deno.test("picture fades: hostile: ids named like inherited properties are ordinary ids", async () => {
  const fades = new PictureFades();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(fades.alphaOf(word, 0), 1, word);
      assert(fades.start(word, 0), word);
      assertEquals(fades.alphaOf(word, 0), 0, word);
    }
  });
  assertEquals(fades.size, PROTOTYPE_WORDS.length);
});

Deno.test("picture fades: hostile: thousands of pictures arriving at once fade only the first few", () => {
  const fades = new PictureFades();
  let started = 0;
  for (let index = 0; index < 5_000; index++) if (fades.start(`p${index}`, 0)) started++;
  assertEquals(started, MOST_FADING);
  assertEquals(fades.size, MOST_FADING);
  // The one refused is whole at once; one already fading may restart.
  assertEquals(fades.alphaOf("p4999", 0), 1);
  assert(fades.start("p0", 10));
  assertEquals(fades.size, MOST_FADING);
});
