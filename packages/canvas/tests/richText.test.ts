/**
 * @module
 * Rich text on the canvas (#170, ADR-0121): a line cut into runs of the same marks, colors read
 * from the palette or a hex code, list lines indented after their markers; the middle level of
 * detail drawing marked and listed lines run by run within a frame's budget, and an image of the
 * board painting them the same way. A text with neither is drawn exactly as before.
 */
import { assert, assertEquals } from "@std/assert";
import { Graphics, Text } from "pixi.js";
import { NO_STYLE, type TextMark } from "@notorious/model/blocks";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { BLOCK_DRAWINGS } from "../src/blocks/registry.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import {
  drawsRich,
  itemOfLine,
  lineRuns,
  lineStart,
  markColor,
  MAX_DRAWN_MARKS,
  richLinesOf,
  runOffsets,
} from "../src/textRuns.ts";
import { paintRichLine, type RichLineContext, runFont } from "../src/richLine.ts";

/**
 * A text block with its defaults filled in.
 */
function textBlock(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 400,
    h: 200,
    title: "",
    text: "Bold and plain",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

Deno.test("runs: a line is cut where its marks start and end", () => {
  const marks: TextMark[] = [
    { from: 0, to: 4, mark: "bold" },
    { from: 2, to: 8, mark: "link", value: "https://x.y" },
    { from: 9, to: 14, mark: "color", value: "#ff0000" },
  ];
  const runs = lineRuns("Bold and plain", 0, marks, FALLBACK_THEME);
  assertEquals(runs.map((run) => run.text), ["Bo", "ld", " and", " ", "plain"]);
  assertEquals(runs.map((run) => run.bold), [true, true, false, false, false]);
  assertEquals(runs.map((run) => run.underline), [false, true, true, false, false]);
  assertEquals(runs[4]?.color, 0xff0000);
  // A line starting further in reads the marks from where it starts.
  assertEquals(lineRuns("plain", 9, marks, FALLBACK_THEME).map((run) => run.color), [0xff0000]);
});

Deno.test("runs: palette colors, hex codes, and nothing else", () => {
  const red = FALLBACK_THEME.palette.get("red")?.fill;
  assert(red !== undefined);
  assertEquals(markColor("red", FALLBACK_THEME), red);
  assertEquals(markColor("#00FF00", FALLBACK_THEME), 0x00ff00);
  for (const value of ["#ff", "url(x)", "red;background:url(x)", 3, null, ...PROTOTYPE_WORDS]) {
    assertEquals(markColor(value, FALLBACK_THEME), null, String(value));
  }
});

Deno.test("runs: list lines are indented, the first line of each item drawing its marker", () => {
  const block = textBlock({
    text: "Title\nfirst item\nsecond",
    lines: [{ line: 1, list: "ordered" }, { line: 2, list: "bullet", indent: 1 }],
  });
  const rich = richLinesOf(block);
  assert(rich !== undefined);
  assertEquals(itemOfLine(rich, 0), null);
  assertEquals(itemOfLine(rich, 6)?.marker, "1.");
  assertEquals(itemOfLine(rich, 6)?.first, true);
  // A wrapped line inside the item draws no marker.
  assertEquals(itemOfLine(rich, 9)?.first, false);
  assertEquals(itemOfLine(rich, 17)?.marker, "◦");
  assertEquals(richLinesOf(textBlock()), undefined);
});

Deno.test("runs: widths add up left to right; a line is placed by its alignment", () => {
  assertEquals(runOffsets([10, 20, 5]), { offsets: [0, 10, 30], width: 35 });
  assertEquals(runOffsets([10, Number.NaN, -3, 5]), { offsets: [0, 10, 10, 10], width: 15 });
  assertEquals(lineStart("left", 8, 100), 8);
  assertEquals(lineStart("center", 200, 100), 150);
  assertEquals(lineStart("right", 392, 100), 292);
});

Deno.test("runs: hostile: a line under very many marks is drawn as one piece", () => {
  const marks: TextMark[] = Array.from({ length: MAX_DRAWN_MARKS + 1 }, (_, at) => ({
    from: at,
    to: at + 1,
    mark: at % 2 === 0 ? "bold" : "italic",
  }));
  const rich = richLinesOf(textBlock({ text: "x".repeat(100), marks }));
  assert(rich !== undefined);
  assertEquals(drawsRich(rich, 0, 100), false);
  assertEquals(drawsRich(rich, 50, 10), false);
  assertEquals(drawsRich(richLinesOf(textBlock({ marks: marks.slice(0, 3) })), 0, 3), true);
  assertEquals(drawsRich(undefined, 0, 10), false);
});

/**
 * The parts a sprite's lines hold.
 */
function lineParts(sprite: BlockSprite) {
  return sprite.container.children.at(-1)?.children ?? [];
}

Deno.test("sprite: a marked and listed text block is drawn run by run, its marker beside it", () => {
  const block = textBlock({
    text: "Bold and plain\nan item",
    marks: [{ from: 0, to: 4, mark: "bold" }, { from: 9, to: 14, mark: "strike" }],
    lines: [{ line: 1, list: "bullet" }],
    style: Object.freeze({ widthMode: "fixed" }),
  });
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.textBlock, FALLBACK_THEME);
  sprite.draw(block, [], FALLBACK_THEME, true);
  sprite.drawLines({ top: -1e6, bottom: 1e6 }, 96);
  const parts = lineParts(sprite);
  const texts = parts.flatMap((part) => part instanceof Text ? [part] : []);
  assertEquals(texts.map((text) => text.text), ["Bold", " and ", "plain", "an item", "•"]);
  assertEquals(texts[0]?.style.fontWeight, "700");
  assert(parts.some((part) => part instanceof Graphics), "the strike drawn as a line");
  // Runs sit side by side.
  const [bold, and, plain] = texts;
  assert(bold !== undefined && and !== undefined && plain !== undefined);
  assert(bold.x < and.x && and.x < plain.x, "each run after the one before");
  sprite.destroy();
});

Deno.test("sprite: a text with no marks or lists draws one Text a line, as before", () => {
  const block = textBlock({ text: "one\ntwo" });
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.textBlock, FALLBACK_THEME);
  sprite.draw(block, [], FALLBACK_THEME, true);
  sprite.drawLines({ top: -1e6, bottom: 1e6 }, 96);
  const parts = lineParts(sprite);
  assertEquals(parts.length, 2);
  assert(parts.every((part) => part instanceof Text));
  sprite.destroy();
});

Deno.test("sprite: a frame never builds more pieces than its budget", () => {
  const text = Array.from({ length: 200 }, (_, line) => `bold ${line} and plain`).join("\n");
  const marks: TextMark[] = Array.from({ length: 200 }, (_, line) => {
    const from = text.split("\n").slice(0, line).join("\n").length + (line === 0 ? 0 : 1);
    return { from, to: from + 4, mark: "bold" };
  });
  const block = textBlock({ text, marks, h: 1e5, style: Object.freeze({ widthMode: "fixed" }) });
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.textBlock, FALLBACK_THEME);
  sprite.draw(block, [], FALLBACK_THEME, true);
  const window = { top: -1e6, bottom: 1e6 };
  for (let frame = 0; frame < 50 && sprite.owesLines(window); frame++) {
    const before = lineParts(sprite).length;
    const built = sprite.drawLines(window, 96);
    assert(built <= 96, `frame ${frame} built ${built}`);
    assert(lineParts(sprite).length - before <= 96);
  }
  assert(!sprite.owesLines(window), "every line built over the frames");
  sprite.destroy();
});

/**
 * A 2D context that records what is painted, each character eight pixels wide.
 */
function paintedContext() {
  const painted: string[] = [];
  const context: RichLineContext = {
    font: "",
    fillStyle: "",
    textAlign: "left",
    fillText: (text: string, x: number, y: number) => void painted.push(`text ${text} ${x} ${y}`),
    fillRect: (x: number, y: number, width: number) => void painted.push(`rect ${x} ${y} ${width}`),
    measureText: (text: string) => ({ width: text.length * 8 }),
  };
  return { context, painted };
}

Deno.test("image: a rich line is painted run by run with its lines and marker", () => {
  const block = textBlock({
    text: "Bold under\nitem",
    marks: [{ from: 0, to: 4, mark: "bold" }, { from: 5, to: 10, mark: "underline" }],
    lines: [{ line: 1, list: "ordered", indent: 1 }],
  });
  const rich = richLinesOf(block);
  assert(rich !== undefined);
  const body = BLOCK_DRAWINGS.textBlock.textLook(block, FALLBACK_THEME).body;
  assert(body !== null);
  // The first line: its runs side by side, the underline under the second.
  const { context, painted } = paintedContext();
  const paint = { body, theme: FALLBACK_THEME, hex: (color: number) => `#${color}` };
  paintRichLine(context, rich, { text: "Bold under", from: 0, x: 0, y: 0 }, paint);
  assertEquals(painted.filter((line) => line.startsWith("text")), [
    "text Bold 0 0",
    "text   32 0",
    "text under 40 0",
  ]);
  assert(painted.some((line) => line.startsWith("rect 40 ")), "the underline under its run");
  // The list line: its number, then its text two levels in.
  const item = paintedContext();
  paintRichLine(item.context, rich, { text: "item", from: 11, x: 0, y: 30 }, paint);
  const size = body.fontSize;
  assert(item.painted.some((line) => line.startsWith("text 1. ")), "the number painted");
  assert(item.painted.includes(`text item ${2 * 1.5 * size} 30`), "the item indented two levels");
  const run = {
    text: "x",
    bold: true,
    italic: true,
    underline: false,
    strike: false,
    color: null,
    highlight: null,
  };
  assertEquals(runFont(run, body), `italic 700 ${size}px ${body.fontFamily}`);
});
