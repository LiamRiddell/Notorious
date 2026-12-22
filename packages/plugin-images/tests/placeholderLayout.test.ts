/**
 * @module
 * An image placeholder's layout (../src/placeholderLayout.ts, #1838, #3030): the numbers the canvas
 * draws the middle level from are the ones the kit's card is written with (read from the card's
 * source and the kit's tokens, so a change to either fails here), the parts sit centered in the
 * box, a narrow card draws less, and a size that is no size places nothing. The canvas's drawing
 * puts its words and glyph where the layout says.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  FALLBACK_THEME,
  type PenPaint,
  type PenStroke,
  type SceneBlock,
  type ShapePen,
} from "@notorious/canvas/plugin";
import { IMAGE_DRAWING } from "../src/imageDrawing.ts";
import {
  PLACEHOLDER_EDGE,
  PLACEHOLDER_GAP,
  PLACEHOLDER_ICON_MIN_WIDTH,
  PLACEHOLDER_ICON_SIZE,
  PLACEHOLDER_LINE_HEIGHT,
  PLACEHOLDER_LINE_MIN_WIDTH,
  PLACEHOLDER_LINE_SIZE,
  PLACEHOLDER_PADDING_CAP,
  placeholderLayout,
  placeholderParts,
} from "../src/placeholderLayout.ts";

const card = await Deno.readTextFile(new URL("../src/imageCard.tsx", import.meta.url));
const tokens = await Deno.readTextFile(new URL("../../ui/tokens/tokens.css", import.meta.url));

/**
 * The first declared value of a kit token, in pixels.
 */
function pixels(token: string): number {
  const found = new RegExp(String.raw`--${token}:\s*(\d+)px;`).exec(tokens)?.[1];
  assert(found !== undefined, `--${token} is declared in pixels`);
  return Number(found);
}

Deno.test("placeholder layout: its numbers are the kit card's, read from the card and the tokens", () => {
  assertStringIncludes(card, 'border: "1px solid var(--border)"');
  assertEquals(PLACEHOLDER_EDGE, 1);
  assertStringIncludes(card, 'name="image" size="lg"');
  assertEquals(PLACEHOLDER_ICON_SIZE, pixels("icon-lg"));
  assertStringIncludes(card, 'gap: "var(--space-2)"');
  assert(tokens.includes("--space-2: calc(var(--space-unit) * 2);"));
  assertEquals(PLACEHOLDER_GAP, pixels("space-unit") * 2);
  assertStringIncludes(card, "min(var(--card-padding-board), 25%)");
  assertEquals(PLACEHOLDER_PADDING_CAP, pixels("card-padding-board"));
  assertStringIncludes(card, 'font: "var(--text-caption) var(--font-sans)"');
  const caption = /\.text-caption \{[^}]*font-size: (\d+)px; line-height: (\d+)px/.exec(tokens);
  assertEquals(PLACEHOLDER_LINE_SIZE, Number(caption?.[1]));
  assertEquals(PLACEHOLDER_LINE_HEIGHT, Number(caption?.[2]));
});

Deno.test("placeholder layout: a card draws only what fits", () => {
  assertEquals(placeholderParts(PLACEHOLDER_ICON_MIN_WIDTH - 1), { icon: false, line: false });
  assertEquals(placeholderParts(PLACEHOLDER_ICON_MIN_WIDTH), { icon: true, line: false });
  assertEquals(placeholderParts(PLACEHOLDER_LINE_MIN_WIDTH), { icon: true, line: true });
  for (const width of [Number.NaN, Infinity, -5, 0]) {
    assertEquals(placeholderParts(width), { icon: false, line: false });
  }
});

Deno.test("placeholder layout: the glyph over the words, centered in the box inside its edge", () => {
  const layout = placeholderLayout(320, 320);
  // 20 + 8 + 20 = 48 tall, in a box 318 tall inside the edge: 135 above and below it.
  assertEquals(layout.icon, { x: 150, y: 136 });
  assertEquals(layout.line, { middle: 160, top: 164 });
  assertEquals(layout.padding, 16);
  assertEquals(layout.room, 318 - 32);
});

Deno.test("placeholder layout: a narrow card pads by a quarter of its width and a short one centers and clips", () => {
  const narrow = placeholderLayout(60, 200);
  assertEquals(narrow.padding, 14.5);
  assertEquals(narrow.line, null);
  assertEquals(narrow.icon?.x, 20);
  const short = placeholderLayout(200, 30);
  // 48 tall in a box 28 tall: it starts above the box and is clipped by the card, as the card's
  // centered column does.
  assertEquals(short.icon?.y, 1 + (28 - 48) / 2);
});

Deno.test("placeholder layout: a size that is no size places nothing", () => {
  for (const bad of [Number.NaN, Infinity, -1, 0]) {
    assertEquals(placeholderLayout(bad, 100).icon, null);
    assertEquals(placeholderLayout(100, bad).line, null);
  }
});

/**
 * A placeholder image `w` by `h`, waiting for its picture.
 */
function placeholder(w: number, h: number): SceneBlock {
  return {
    id: "i",
    kind: "image",
    x: 0,
    y: 0,
    w,
    h,
    title: "",
    text: "A harbor at dawn",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    picture: { state: "failed", bitmap: null, url: null, color: null },
  };
}

Deno.test("placeholder drawing: the words are centered where the layout puts the line", () => {
  const block = placeholder(320, 320);
  const title = IMAGE_DRAWING.textLook(block, FALLBACK_THEME).title;
  const layout = placeholderLayout(320, 320);
  assertEquals(title?.align, "center");
  assertEquals(title?.x, layout.line?.middle);
  assertEquals(title?.fontSize, PLACEHOLDER_LINE_SIZE);
  // The glyphs sit in the 20 tall line as the page's line height sets them: inside its box.
  const top = layout.line?.top ?? 0;
  assert((title?.y ?? 0) >= top && (title?.y ?? 0) <= top + PLACEHOLDER_LINE_HEIGHT);
  // A strip too narrow for words draws none.
  assertEquals(IMAGE_DRAWING.textLook(placeholder(60, 200), FALLBACK_THEME).title, null);
});

/**
 * A pen that keeps the strokes and fills it is asked for, with the box of each rounded rectangle.
 */
class RecordingPen implements ShapePen {
  rounded: number[][] = [];
  strokes = 0;
  fills = 0;
  rect(): this {
    return this;
  }
  roundRect(x: number, y: number, w: number, h: number): this {
    this.rounded.push([x, y, w, h]);
    return this;
  }
  circle(): this {
    return this;
  }
  ellipse(): this {
    return this;
  }
  poly(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  fill(_style: PenPaint): this {
    this.fills += 1;
    return this;
  }
  stroke(_style: PenStroke): this {
    this.strokes += 1;
    return this;
  }
}

Deno.test("placeholder drawing: the glyph is drawn in the box the layout gives, and not far out or in a sliver", () => {
  const pen = new RecordingPen();
  IMAGE_DRAWING.drawShape(pen, placeholder(320, 320), 320, FALLBACK_THEME, false);
  const icon = placeholderLayout(320, 320).icon;
  assert(icon !== null);
  // The frame is inside the glyph's box.
  const frame = pen.rounded.at(-1) ?? [];
  assert((frame[0] ?? 0) >= icon.x && (frame[1] ?? 0) >= icon.y);
  assert((frame[0] ?? 0) + (frame[2] ?? 0) <= icon.x + PLACEHOLDER_ICON_SIZE + 1e-9);
  assert((frame[1] ?? 0) + (frame[3] ?? 0) <= icon.y + PLACEHOLDER_ICON_SIZE + 1e-9);
  const far = new RecordingPen();
  IMAGE_DRAWING.drawShape(far, placeholder(320, 320), 320, FALLBACK_THEME, true);
  assertEquals(far.strokes, 0, "a far tile has no glyph");
  const sliver = new RecordingPen();
  IMAGE_DRAWING.drawShape(sliver, placeholder(20, 320), 320, FALLBACK_THEME, false);
  // The card's own fill and edge, and for the wide one the glyph's frame besides.
  assertEquals(sliver.rounded.length + 1, pen.rounded.length, "a sliver draws no glyph");
});
