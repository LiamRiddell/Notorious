/**
 * @module
 * Tests for fitting text inside a fixed box (#106): the largest size on the ladder that fits,
 * a word broken only at the smallest size, text clipped at the smallest size said not to fit,
 * a size set by the style kept, the cache answering a fit made before, and a sticky's fit read
 * from its stored size and style. Hostile input is fitted or refused honestly, never thrown: an
 * empty text, one character, a 500-character word, Chinese without spaces, emoji, right to left,
 * boxes of 1 by 1, 40 by 40 and a million, and a measure answering NaN.
 */
import {
  STICKY_FIT_SIZES,
  STICKY_INSET,
  STICKY_LEADING,
  stickyFit,
  stickyText,
} from "#sticky-drawing";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, TEXT_EDGES } from "#test-kit";
import {
  averageWidth,
  type CharacterWidth,
  FIT_CACHE_SIZE,
  FIT_SIZES,
  fitText,
  SMALLEST_FIT_SIZE,
  textAtSize,
} from "../src/textFit.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { Text } from "pixi.js";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { CLIPPED_LINE_ALPHA, type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { glyphDrop } from "../src/lineBox.ts";

/**
 * Every character half the type size wide, so line counts are easy to work out.
 */
const HALF: CharacterWidth = () => 0.5;

/**
 * The plain style: a leading of 1.4 and no title.
 */
const PLAIN = Object.freeze({ leading: 1.4, titleEnd: 0 });

/**
 * A sticky at a size, holding `text`.
 */
function sticky(text: string, w = 220, h = 200, style: SceneBlock["style"] = {}): SceneBlock {
  return {
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w,
    h,
    title: "",
    text,
    parent: null,
    collapsed: false,
    style,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

Deno.test("text fit: the largest size on the ladder that fits", () => {
  // One character in a 196 by 176 room: 120 fits (one line of 168), 144 does not (201.6).
  const one = fitText("a", { w: 196, h: 176 }, PLAIN, HALF);
  assertEquals(one.fontSize, 120);
  assertEquals(one.fits, true);
  assertEquals(one.lines.length, 1);
  // More text, smaller type: each step down the ladder is taken only when the one above fails.
  const sizes = [1, 10, 100].map((words) =>
    fitText(Array(words).fill("word").join(" "), { w: 196, h: 176 }, PLAIN, HALF).fontSize
  );
  const [single, ten, hundred] = sizes;
  assert(
    single !== undefined && ten !== undefined && hundred !== undefined && single > ten &&
      ten > hundred,
    `sizes step down: ${sizes}`,
  );
  for (const size of sizes) assert(FIT_SIZES.includes(size), `${size} is on the ladder`);
});

Deno.test("text fit: the size it picks fits, and the next size up does not", () => {
  const text = "The quick brown fox jumps over the lazy dog again and again";
  const box = { w: 196, h: 176 };
  const fit = fitText(text, box, PLAIN, HALF);
  assert(fit.fits);
  assert(fit.lines.length * fit.lineHeight <= box.h, "its lines fit the height");
  const next = FIT_SIZES[FIT_SIZES.indexOf(fit.fontSize) + 1];
  assert(next !== undefined);
  assertEquals(textAtSize(text, box, PLAIN, next, HALF).fits, false, "one step up overflows");
});

Deno.test("text fit: a word too long for a line is broken only at the smallest size", () => {
  // A 30-letter word is 15 em: 13 units wide at 10 is 150, which fits 196, so no break at 10;
  // at 14 it is 210, too wide, so 12 is the largest size without a break.
  const word = "x".repeat(30);
  const fit = fitText(word, { w: 196, h: 176 }, PLAIN, HALF);
  assertEquals(fit.fontSize, 12);
  assertEquals(fit.lines.length, 1, "the word stays whole");
  // A 500-character word cannot stay whole: it is broken at the smallest size, over lines.
  const long = fitText("y".repeat(500), { w: 196, h: 176 }, PLAIN, HALF);
  assertEquals(long.fontSize, SMALLEST_FIT_SIZE);
  assert(long.lines.length > 1, "broken over lines");
});

Deno.test("text fit: text that does not fit at the smallest size is clipped and said so", () => {
  const text = Array(3_000).fill("word").join(" ");
  const fit = fitText(text, { w: 196, h: 176 }, PLAIN, HALF);
  assertEquals(fit.fontSize, SMALLEST_FIT_SIZE);
  assertEquals(fit.fits, false);
  assertEquals(fit.lines.length, Math.floor(176 / (SMALLEST_FIT_SIZE * 1.4)), "the lines that fit");
});

Deno.test("text fit: Chinese without spaces breaks between characters, never down to 10", () => {
  const text = "我们今天在白板上讨论新的产品计划和下一步的工作安排";
  const fit = fitText(text, { w: 196, h: 176 }, PLAIN, () => 1);
  assert(fit.fits);
  assert(fit.fontSize > SMALLEST_FIT_SIZE, `fitted at ${fit.fontSize}`);
  assert(fit.lines.length > 1, "wrapped between characters");
});

Deno.test("text fit: emoji are never split, right-to-left text fits as any other", () => {
  const emoji = "\u{1F642}".repeat(40);
  const fit = fitText(emoji, { w: 196, h: 176 }, PLAIN, () => 1);
  for (const line of fit.lines) {
    const code = emoji.charCodeAt(line.start);
    assert(!(code >= 0xdc00 && code <= 0xdfff), "no line starts inside an emoji");
  }
  const hebrew = fitText("שלום עולם", { w: 196, h: 176 }, PLAIN, HALF);
  assert(hebrew.fits);
  assertEquals(hebrew.fontSize, fitText("abcd efgh", { w: 196, h: 176 }, PLAIN, HALF).fontSize);
});

Deno.test("text fit: empty text fits at the largest size its one line allows", () => {
  const fit = fitText("", { w: 196, h: 176 }, PLAIN, HALF);
  assertEquals(fit.fontSize, 120);
  assertEquals(fit.fits, true);
});

Deno.test("text fit: boxes of 1 by 1, 40 by 40 and a million", () => {
  const tiny = fitText("hello", { w: 1, h: 1 }, PLAIN, HALF);
  assertEquals(tiny.fontSize, SMALLEST_FIT_SIZE);
  assertEquals(tiny.fits, false, "nothing fits a box one unit square");
  assertEquals(tiny.lines.length, 0);
  const small = fitText("hi", { w: 40, h: 40 }, PLAIN, HALF);
  assert(small.fits);
  assertEquals(small.fontSize, 24);
  const huge = fitText("hello there", { w: 1e6, h: 1e6 }, PLAIN, HALF);
  assertEquals(huge.fontSize, 144, "the largest size caps a box with room to spare");
});

Deno.test("text fit: a measure answering NaN, a negative or infinity reads as the average", () => {
  for (const width of [NaN, -1, Infinity, -Infinity]) {
    const fit = fitText("measured badly", { w: 196, h: 176 }, PLAIN, () => width);
    const average = fitText("measured badly", { w: 196, h: 176 }, PLAIN, averageWidth);
    assertEquals(fit.fontSize, average.fontSize, `${width} reads as the average`);
  }
});

Deno.test("text fit: hostile boxes and leadings are refused honestly", () => {
  for (const edge of NUMERIC_EDGES) {
    const box = fitText("text", { w: edge, h: 100 }, PLAIN, HALF);
    if (!(Number.isFinite(edge) && edge > 0)) {
      assertEquals(box.fits, false, `a width of ${edge} fits nothing`);
      assertEquals(box.lines.length, 0);
    }
    const leading = fitText("text", { w: 196, h: 176 }, { leading: edge, titleEnd: edge }, HALF);
    assert(FIT_SIZES.includes(leading.fontSize), `a leading of ${edge} still fits on the ladder`);
    assert(Number.isFinite(leading.lineHeight) && leading.lineHeight > 0);
  }
  for (const text of TEXT_EDGES) {
    const fit = fitText(text, { w: 196, h: 176 }, PLAIN, HALF);
    assert(FIT_SIZES.includes(fit.fontSize), "every text gets a size on the ladder");
  }
});

Deno.test("text fit: a fit made before is answered from the cache, which stays bounded", () => {
  const calls: string[] = [];
  const counting: CharacterWidth = (character) => {
    calls.push(character);
    return 0.5;
  };
  const first = fitText("cached text", { w: 196, h: 176 }, PLAIN, counting);
  const measured = calls.length;
  const again = fitText("cached text", { w: 196, h: 176 }, PLAIN, counting);
  assertEquals(calls.length, measured, "nothing is measured again");
  assertEquals(again, first);
  // Other boxes are fitted afresh, and the oldest fits go past the bound.
  for (let index = 0; index <= FIT_CACHE_SIZE; index++) {
    fitText("cached text", { w: 100 + index, h: 177 }, PLAIN, counting);
  }
  const before = calls.length;
  fitText("cached text", { w: 196, h: 176 }, PLAIN, counting);
  assert(calls.length > before, "the oldest fit was let go");
});

Deno.test("text fit: a size the style sets is kept, wrapped and clipped", () => {
  const text = Array(200).fill("word").join(" ");
  const set = textAtSize(text, { w: 196, h: 176 }, PLAIN, 24, HALF);
  assertEquals(set.fontSize, 24);
  assertEquals(set.fits, false);
  assertEquals(set.lines.length, Math.floor(176 / (24 * 1.4)));
  assertEquals(textAtSize("x", { w: 196, h: 176 }, PLAIN, NaN, HALF).fontSize, SMALLEST_FIT_SIZE);
});

Deno.test("text fit: 3,000 characters fit within 2 ms a keystroke", () => {
  const words = "plan the launch with the team and check the numbers again ";
  let text = words.repeat(Math.ceil(3_000 / words.length)).slice(0, 3_000);
  const samples: number[] = [];
  for (let round = 0; round < 60; round++) {
    text = text.slice(0, -1) + String.fromCharCode(97 + (round % 26));
    const start = performance.now();
    fitText(text, { w: 196, h: 176 }, PLAIN, averageWidth);
    samples.push(performance.now() - start);
  }
  samples.sort((left, right) => left - right);
  const median = samples[Math.floor(samples.length / 2)] ?? 0;
  assertFasterThan(median, 2, `the median fit took ${median.toFixed(2)} ms`);
});

Deno.test("sticky fit: its stored size less the padding, Auto fitting and a set size kept", () => {
  const auto = stickyFit(sticky("Hi"), FALLBACK_THEME, () => HALF);
  const room = { w: 220 - STICKY_INSET * 2, h: 200 - STICKY_INSET * 2 };
  assertEquals(
    auto.fontSize,
    fitText("Hi", room, { leading: STICKY_LEADING, titleEnd: 0 }, HALF, STICKY_FIT_SIZES).fontSize,
  );
  assertEquals(auto.text, "Hi");
  const set = stickyFit(sticky("Hi", 220, 200, { fontSize: 18 }), FALLBACK_THEME, () => HALF);
  assertEquals(set.fontSize, 18);
  // A taller sticky never changes its height to fit: the text steps down instead.
  const long = stickyFit(sticky(Array(100).fill("word").join(" ")), FALLBACK_THEME, () => HALF);
  assert(long.fontSize < auto.fontSize);
});

Deno.test("sticky fit: the title is a bold first line over the text", () => {
  assertEquals(stickyText({ title: "Plan", text: "Ship it" }), {
    text: "Plan\nShip it",
    titleEnd: 4,
  });
  assertEquals(stickyText({ title: "  ", text: "Ship it" }), { text: "Ship it", titleEnd: 0 });
  assertEquals(stickyText({ title: "Plan", text: " " }), { text: "Plan", titleEnd: 4 });
  const bold: string[] = [];
  stickyFit({ ...sticky("Ship it"), title: "Plan" }, FALLBACK_THEME, () => (character, heavy) => {
    if (heavy) bold.push(character);
    return 0.5;
  });
  assertEquals([...new Set(bold)].join(""), "Plan", "only the title is measured bold");
});

/**
 * The Pixi Text objects a sprite has built for its lines.
 */
function builtLines(sprite: BlockSprite): Text[] {
  const lines = sprite.container.children.at(-1);
  return (lines?.children ?? []).filter((child): child is Text => child instanceof Text);
}

Deno.test("sticky sprite: the canvas draws the fitted size, the box never growing", () => {
  let previous = Infinity;
  for (const words of [1, 10, 100, 1_000]) {
    const shown = sticky(Array(words).fill("word").join(" "));
    const sprite = new BlockSprite(shown, drawingOf("sticky"), FALLBACK_THEME);
    sprite.draw(shown, [], FALLBACK_THEME, true);
    sprite.drawLines({ top: -1e9, bottom: 1e9 }, 1_000);
    const lines = builtLines(sprite);
    const fit = stickyFit(shown, FALLBACK_THEME);
    assert(lines.length > 0);
    for (const line of lines) assertEquals(line.style.fontSize, fit.fontSize);
    assert(fit.fontSize <= previous, `${words} words draw no larger than fewer`);
    previous = fit.fontSize;
    // Each line's Text sits its glyph drop below its line's top (#1419); the line ends a line
    // height below that top.
    const drop = glyphDrop(fit.lineHeight, fit.fontSize, null);
    const bottom = Math.max(...lines.map((line) => line.y - drop + fit.lineHeight));
    assert(bottom <= shown.h - STICKY_INSET + 0.5, "the lines stay inside the sticky");
    sprite.destroy();
  }
});

Deno.test("sticky sprite: clipped text fades over its last line, from the top", () => {
  const shown = sticky(Array(1_000).fill("word").join(" "));
  const sprite = new BlockSprite(shown, drawingOf("sticky"), FALLBACK_THEME);
  sprite.draw(shown, [], FALLBACK_THEME, true);
  sprite.drawLines({ top: -1e9, bottom: 1e9 }, 1_000);
  const lines = builtLines(sprite);
  // Each line's glyphs sit in the middle of its height (#1419); with no canvas to measure the
  // font, the em box stands in for its box.
  const fit = stickyFit(shown, FALLBACK_THEME);
  const drop = glyphDrop(fit.lineHeight, fit.fontSize, null);
  assertEquals(lines[0]?.y, STICKY_INSET + drop, "clipped text starts at the top");
  assertEquals(lines.at(-1)?.alpha, CLIPPED_LINE_ALPHA);
  assertEquals(lines[0]?.alpha, 1);
  sprite.destroy();
});

Deno.test("sticky sprite: text that fits sits in the middle, none of it faded", () => {
  const shown = sticky("Hello");
  const sprite = new BlockSprite(shown, drawingOf("sticky"), FALLBACK_THEME);
  sprite.draw(shown, [], FALLBACK_THEME, true);
  sprite.drawLines({ top: -1e9, bottom: 1e9 }, 1_000);
  const [line] = builtLines(sprite);
  const fit = stickyFit(shown, FALLBACK_THEME);
  const drop = glyphDrop(fit.lineHeight, fit.fontSize, null);
  assertEquals(line?.y, STICKY_INSET + (shown.h - STICKY_INSET * 2 - fit.lineHeight) / 2 + drop);
  assertEquals(line?.alpha, 1);
  sprite.destroy();
});

Deno.test("text fit: widths are taken at the size tried, as an optical size axis draws them", () => {
  // Letters 0.5 wide at 24 and above, 0.62 below: a 15 letter word fits 196 at 24 (180) but its
  // widths at 18 (167.4) would still fit, and at 32 (240) it does not.
  const optical: CharacterWidth = (_character, _bold, size) => size >= 24 ? 0.5 : 0.62;
  const fit = fitText("x".repeat(15), { w: 196, h: 176 }, PLAIN, optical);
  assertEquals(fit.fontSize, 24);
  // One width for every size would pick wrongly: 0.62 everywhere fits only 18.
  const flat = fitText("x".repeat(15), { w: 196, h: 176 }, PLAIN, () => 0.62);
  assertEquals(flat.fontSize, 18);
  const sizes: number[] = [];
  textAtSize("abc", { w: 196, h: 176 }, PLAIN, 17, (_character, _bold, size) => {
    sizes.push(size);
    return 0.5;
  });
  assertEquals([...new Set(sizes)], [17], "a set size is measured at that size");
});

Deno.test("fit range: a sticky fits every whole size from 64 down to 6, as the reference whiteboard's does (ADR-0442)", () => {
  const box = { w: 151, h: 151 };
  const style = { leading: STICKY_LEADING, titleEnd: 0 };
  // One short word takes the cap, 64, where the ladder would go on to 120.
  assertEquals(fitText("Hi", box, style, HALF, STICKY_FIT_SIZES).fontSize, 64);
  assert(fitText("Hi", box, style, HALF).fontSize > 64);
  // More words step down by whole sizes, never off the range.
  let previous = 64;
  for (const words of [3, 10, 37, 73]) {
    const fit = fitText(Array(words).fill("word").join(" "), box, style, HALF, STICKY_FIT_SIZES);
    assert(Number.isInteger(fit.fontSize) && fit.fontSize <= previous, `${words}: ${fit.fontSize}`);
    assert(fit.fits, `${words} words fit`);
    previous = fit.fontSize;
  }
  // Too long even at 6: laid out at 6 and said not to fit; a word broken only at 6.
  const long = fitText(Array(2_000).fill("word").join(" "), box, style, HALF, STICKY_FIT_SIZES);
  assertEquals([long.fontSize, long.fits], [6, false]);
});

Deno.test("fit range: boundary: the largest whole size that fits, the next one up does not", () => {
  const box = { w: 151, h: 151 };
  const style = { leading: STICKY_LEADING, titleEnd: 0 };
  const text = "Ship the alpha by Friday";
  const fit = fitText(text, box, style, HALF, STICKY_FIT_SIZES);
  const above = fitText(text, box, style, HALF, { smallest: fit.fontSize + 1, largest: 64 });
  assert(fit.fits);
  assertEquals(above.fits, false, `${fit.fontSize + 1} does not fit`);
  // A range of one size fits at it or clips at it.
  assertEquals(fitText(text, box, style, HALF, { smallest: 9, largest: 9 }).fontSize, 9);
});

Deno.test("fit range: hostile: a range that is no range reads as the ladder", () => {
  const box = { w: 151, h: 151 };
  const style = { leading: STICKY_LEADING, titleEnd: 0 };
  const ladder = fitText("Hi", box, style, HALF).fontSize;
  const hostile = [
    { smallest: 0, largest: 64 },
    { smallest: 64, largest: 6 },
    { smallest: 6.5, largest: 64 },
    { smallest: Number.NaN, largest: 64 },
    { smallest: 6, largest: 1e9 },
    { smallest: -6, largest: Number.POSITIVE_INFINITY },
  ];
  for (const range of hostile) {
    assertEquals(fitText("Hi", box, style, HALF, range).fontSize, ladder, JSON.stringify(range));
  }
  // The cache keeps a range's fit apart from the ladder's.
  assertEquals(fitText("Hi", box, style, HALF, STICKY_FIT_SIZES).fontSize, 64);
  assertEquals(fitText("Hi", box, style, HALF).fontSize, ladder);
});
