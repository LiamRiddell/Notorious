/**
 * @module
 * Tests that a sticky's text is fitted in the face it is drawn in (parity_20, ADR-0415, ADR-0442):
 * the canvas face, Noto Sans, when the sticky names no face, a face it names otherwise; and that
 * the fitted text never overflows its room, for 1 to 40 words, when it is drawn in that face.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import { type CharacterWidth, FALLBACK_THEME, FIT_SLACK } from "@notorious/canvas/plugin";
import { STICKY_INSET, STICKY_LEADING, stickyFit } from "../src/stickyDrawing.ts";

/**
 * Noto Sans's advance widths, as shares of the type size, for the letters the samples use.
 */
const NOTO: ReadonlyMap<string, number> = new Map([
  [" ", 0.26],
  ["S", 0.55],
  ["a", 0.56],
  ["b", 0.61],
  ["d", 0.61],
  ["e", 0.56],
  ["f", 0.35],
  ["h", 0.61],
  ["i", 0.26],
  ["l", 0.26],
  ["m", 0.93],
  ["n", 0.61],
  ["o", 0.6],
  ["p", 0.61],
  ["r", 0.41],
  ["t", 0.36],
  ["u", 0.61],
  ["v", 0.52],
  ["y", 0.52],
]);

/**
 * The canvas face's widths, Noto Sans's: wider than the old "sans" face's.
 */
const WIDE: CharacterWidth = (character) => NOTO.get(character) ?? 0.58;

/**
 * The old face's widths, 7% narrower, which the fit used to measure with.
 */
const NARROW: CharacterWidth = (character) => character === " " ? 0.24 : 0.56;

/**
 * A measure that answers each face's widths and records the faces it was asked for.
 */
function faces(asked: string[]): (family: string) => CharacterWidth {
  return (family) => {
    asked.push(family);
    return family === FALLBACK_THEME.fontCanvas ? WIDE : NARROW;
  };
}

/**
 * A 200 sticky holding `words` words of a sample sentence.
 */
function sticky(words: number, style: Record<string, unknown> = NO_STYLE) {
  const sample = "Ship the alpha build to everyone on the team by Friday afternoon".split(" ");
  const text = Array.from({ length: words }, (_, index) => sample[index % sample.length]).join(" ");
  return { w: 200, h: 200, title: "", text, style };
}

/**
 * How wide a line of `text` is drawn in the wide face at `size`, with the fit's slack.
 */
function drawnWidth(text: string, size: number): number {
  return [...text.trimEnd()].reduce((sum, character) => sum + WIDE(character, false, size), 0) *
    size * FIT_SLACK;
}

Deno.test("sticky face: a sticky that names no face is fitted in the canvas face (parity_20)", () => {
  const asked: string[] = [];
  stickyFit(sticky(3), FALLBACK_THEME, faces(asked));
  assertEquals(asked, [FALLBACK_THEME.fontCanvas]);
  // A face the sticky names is the one measured.
  const named: string[] = [];
  stickyFit(sticky(3, { fontFamily: "mono" }), FALLBACK_THEME, faces(named));
  assertEquals(named, [FALLBACK_THEME.fontMono]);
});

Deno.test('sticky face: "Ship the alpha" fits on two lines in the face it is drawn in', () => {
  const fit = stickyFit({ ...sticky(0), text: "Ship the alpha" }, FALLBACK_THEME, faces([]));
  assert(fit.fits);
  assertEquals(fit.lines.length, 2, `at ${fit.fontSize}`);
  for (const line of fit.lines) {
    assert(drawnWidth("Ship the alpha".slice(line.start, line.end), fit.fontSize) <= 152 + 1e-6);
  }
});

Deno.test("sticky face: the fitted text never overflows its room, for 1 to 40 words", () => {
  const room = { w: 200 - STICKY_INSET * 2, h: 200 - STICKY_INSET * 2 };
  for (let words = 1; words <= 40; words++) {
    const shown = sticky(words);
    const fit = stickyFit(shown, FALLBACK_THEME, faces([]));
    assert(fit.fits, `${words} words fit`);
    assert(fit.lines.length * fit.fontSize * STICKY_LEADING <= room.h + 1e-6, `${words}: height`);
    for (const line of fit.lines) {
      const width = drawnWidth(shown.text.slice(line.start, line.end), fit.fontSize);
      assert(width <= room.w + 1e-6, `${words} words at ${fit.fontSize}: a line ${width} wide`);
    }
    // The whole text is laid out: nothing is cut at the foot.
    assertEquals(fit.lines.at(-1)?.end, shown.text.length, `${words}: every word drawn`);
  }
});
