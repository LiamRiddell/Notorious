/**
 * @module
 * A sticky's short word shown whole (#694): the fit leaves room for the kit Sticky's border as
 * well as its padding (`STICKY_INSET`), and takes a line to be a little wider than its characters
 * measured one by one (`FIT_SLACK`), so the page never wraps a word's last letter onto a line the
 * sticky cannot show. Measured with the kit's Bricolage Grotesque widths, taken from the page in
 * Chromium. Boundary: a word exactly as wide as the room, a word one hundredth wider. Hostile:
 * look-alike and invisible characters, prototype words, a measure that answers nonsense.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  type CharacterWidth,
  FALLBACK_THEME,
  FIT_SIZES,
  FIT_SLACK,
  fitText,
} from "@notorious/canvas/plugin";
import {
  STICKY_BORDER,
  STICKY_INSET,
  STICKY_LEADING,
  STICKY_PADDING,
  stickyFit,
} from "../src/stickyDrawing.ts";

/**
 * Copied data: the widths of a few characters of Bricolage Grotesque as shares of the type size,
 * measured on a 2D canvas in Chromium 141 at each size (its optical size axis makes letters
 * narrower as the type grows). Sizes past 96 measure as 96.
 */
const BRICOLAGE: Readonly<Record<number, Readonly<Record<string, number>>>> = {
  48: { S: 0.608, h: 0.566, i: 0.223, p: 0.581, W: 0.921, M: 0.842, m: 0.864 },
  64: { S: 0.595, h: 0.552, i: 0.21, p: 0.568, W: 0.911, M: 0.818, m: 0.849 },
  80: { S: 0.582, h: 0.539, i: 0.197, p: 0.556, W: 0.9, M: 0.795, m: 0.834 },
  96: { S: 0.569, h: 0.525, i: 0.185, p: 0.543, W: 0.89, M: 0.771, m: 0.819 },
};

/**
 * Copied data: the width the page draws each word at, in pixels, at each size, measured in
 * Chromium 141 with the word on one line. "WWW" is drawn wider than its letters measured alone.
 */
const PAGE_WIDTHS: Readonly<Record<string, Readonly<Record<number, number>>>> = {
  Ship: { 48: 94.95, 64: 123.2, 80: 149.92, 96: 174.92 },
  WWW: { 48: 135.02, 64: 177.92, 80: 219.53, 96: 260.3 },
  Mm: { 48: 81.89, 64: 106.7, 80: 130.33, 96: 152.64 },
};

/**
 * The Bricolage measure: the table's width at the nearest measured size at or below `size`, the
 * smallest measured size below that, and the average for a character it does not hold.
 */
const bricolage: CharacterWidth = (character, _bold, size) => {
  const measured = [96, 80, 64, 48].find((each) => size >= each) ?? 48;
  return BRICOLAGE[measured]?.[character] ?? 0.55;
};

/**
 * A 200 by 160 sticky holding `text`, as the shape switch story draws "Ship".
 */
function sticky(text: string, w = 200, h = 160) {
  return { w, h, title: "", text, style: NO_STYLE };
}

/**
 * The width the page leaves for a sticky's text: its width less the padding and border each
 * side.
 */
function pageRoom(w: number): number {
  return w - (STICKY_PADDING + STICKY_BORDER) * 2;
}

Deno.test("sticky short words: the room is the reference whiteboard's 24 of padding, with no border (ADR-0442)", () => {
  assertEquals(STICKY_PADDING, 24);
  assertEquals(STICKY_BORDER, 0);
  assertEquals(STICKY_INSET, 24);
  assert(FIT_SLACK > 1 && FIT_SLACK < 1.05, "a little wider, never a size smaller for nothing");
});

Deno.test("sticky short words: Ship, WWW and Mm each fit at a size the page shows whole", () => {
  // Ship and Mm reach the reference whiteboard's cap of 64; WWW, wider, takes the largest whole
  // size below it.
  for (const word of ["Ship", "Mm"]) {
    const fit = stickyFit(sticky(word), FALLBACK_THEME, () => bricolage);
    assertEquals([fit.fontSize, fit.fits], [64, true], word);
    assertEquals(fit.lines.map((line) => word.slice(line.start, line.end)), [word]);
    const drawn = PAGE_WIDTHS[word]?.[fit.fontSize] ?? Number.POSITIVE_INFINITY;
    assert(drawn <= pageRoom(200), `${word} at ${fit.fontSize} is ${drawn} on the page`);
  }
  const wide = stickyFit(sticky("WWW"), FALLBACK_THEME, () => bricolage);
  assert(wide.fits && wide.fontSize > 48 && wide.fontSize < 64, `WWW at ${wide.fontSize}`);
  assert(3 * bricolage("W", false, wide.fontSize) * wide.fontSize * FIT_SLACK <= pageRoom(200));
  assert(
    3 * bricolage("W", false, wide.fontSize + 1) * (wide.fontSize + 1) * FIT_SLACK > pageRoom(200),
  );
});

Deno.test("sticky short words: the size above each would have lost a letter or a line", () => {
  // The bug: "Ship" at 96 is 174.92 wide, and the page's room is 174, so its "p" wrapped.
  assert((PAGE_WIDTHS["Ship"]?.[96] ?? 0) > pageRoom(200));
  assert((PAGE_WIDTHS["WWW"]?.[64] ?? 0) > pageRoom(200));
  // "Mm" at 96 is narrow enough, but its line is taller than the room.
  assert(96 * STICKY_LEADING > 160 - STICKY_INSET * 2);
});

Deno.test("fit slack: boundary: a line as wide as the room with its slack fits, a hair wider does not", () => {
  const box = { w: 102, h: 100 };
  const style = { leading: 1.4, titleEnd: 0 };
  // One character whose width at size 14, its slack included, is `at14`; far too wide above 14
  // and narrow below, so 14 is the size the fit lands on when it fits there.
  const sized = (at14: number): CharacterWidth => (_character, _bold, size) =>
    size > 14 ? 100 : size === 14 ? at14 / (14 * FIT_SLACK) : 0.1;
  const exact = fitText("x", box, style, sized(102));
  assertEquals([exact.fontSize, exact.fits], [14, true], "exactly the room");
  assertEquals(fitText("x", box, style, sized(102.01)).fontSize, 12, "a hundredth wider");
  // 101 wide alone fits the room, but 103 with its slack does not: the size below is taken.
  const unslacked: CharacterWidth = (_character, _bold, size) =>
    size > 14 ? 100 : size === 14 ? 101 / 14 : 0.1;
  assertEquals(fitText("x", box, style, unslacked).fontSize, 12, "103 with its slack is too wide");
});

Deno.test("fit slack: every fitted line stays inside the room with its slack", () => {
  const room = { w: 174, h: 134 };
  const style = { leading: STICKY_LEADING, titleEnd: 0 };
  for (const text of ["Ship", "WWW", "Mm", "Ship it today", "a b c d e f g h i j k l m n o p"]) {
    const fit = fitText(text, room, style, bricolage);
    if (!fit.fits) continue;
    for (const line of fit.lines) {
      let width = 0;
      for (const character of text.slice(line.start, line.end).trimEnd()) {
        width += bricolage(character, false, fit.fontSize) * fit.fontSize;
      }
      assert(width * FIT_SLACK <= room.w + 1e-6, `${text} at ${fit.fontSize}: ${width}`);
    }
  }
  assertEquals(FIT_SIZES.includes(fitText("Ship", room, style, bricolage).fontSize), true);
});

Deno.test("sticky short words: hostile: look-alike, invisible and markup text fits or clips, never throws", async () => {
  const texts = [...TEXT_EDGES, "Shi​p", "‮SHIP", "<b>Ship</b>", "W".repeat(10_000)];
  await expectPrototypeUntouched(() => {
    for (const text of [...texts, ...PROTOTYPE_WORDS]) {
      const fit = stickyFit(sticky(text), FALLBACK_THEME, () => bricolage);
      const size = fit.fontSize;
      assert(Number.isInteger(size) && size >= 6 && size <= 64, JSON.stringify(text.slice(0, 20)));
      assert(fit.lines.length * fit.lineHeight <= 160 - STICKY_INSET * 2 + 1e-6);
    }
  });
  // A measure that answers nonsense reads as the average character, so the fit still answers.
  const nonsense: CharacterWidth = () => Number.NaN;
  assertEquals(stickyFit(sticky("Ship"), FALLBACK_THEME, () => nonsense).fits, true);
  // A sticky narrower than its padding has no room and fits nothing.
  assertEquals(stickyFit(sticky("Ship", 48, 160), FALLBACK_THEME, () => bricolage).fits, false);
});
