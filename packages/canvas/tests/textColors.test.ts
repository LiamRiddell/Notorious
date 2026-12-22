/**
 * @module
 * Text colors and highlights on the canvas and in an image of the board (#211, ADR-0121): a
 * highlighted run with no color of its own takes the ink that reads on its highlight, whatever
 * the block's own ink, a color mark wins over it, and an image paints the highlight behind the
 * run and the run in its ink. Hostile values draw nothing of their own.
 */
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE, type TextMark } from "@notorious/model/blocks";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { BLOCK_DRAWINGS } from "../src/blocks/registry.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { highlightInkColor, lineRuns, richLinesOf } from "../src/textRuns.ts";
import { paintRichLine, type RichLineContext } from "../src/richLine.ts";

/**
 * A palette color's fill and ink in the fallback theme.
 */
function paletteOf(name: string): { readonly fill: number; readonly ink: number } {
  const found = FALLBACK_THEME.palette.get(name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found;
}

Deno.test("canvas colors: a highlighted run takes the ink that reads on it, a color winning", () => {
  const marks: TextMark[] = [
    { from: 0, to: 5, mark: "highlight", value: "yellow" },
    { from: 6, to: 11, mark: "highlight", value: "yellow" },
    { from: 6, to: 11, mark: "color", value: "red" },
  ];
  const runs = lineRuns("hello world", 0, marks, FALLBACK_THEME);
  assertEquals(runs.map((run) => run.text), ["hello", " ", "world"]);
  // On a highlight color, the ink a card draws on white: the theme's own text.
  assertEquals(runs[0]?.color, paletteOf("white").ink);
  assertEquals(runs[0]?.highlight, paletteOf("yellow").fill);
  // A plain run keeps the block's ink; a colored one its color over the highlight.
  assertEquals(runs[1]?.color, null);
  assertEquals(runs[2]?.color, paletteOf("red").fill);
  assertEquals(runs[2]?.highlight, paletteOf("yellow").fill);
});

Deno.test("canvas colors: any highlight an agent sets still gets a readable ink", () => {
  assertEquals(highlightInkColor("light_blue", FALLBACK_THEME), paletteOf("white").ink);
  assertEquals(highlightInkColor("dark_blue", FALLBACK_THEME), paletteOf("dark_blue").ink);
  assertEquals(highlightInkColor("#000000", FALLBACK_THEME), 0xffffff);
  assertEquals(highlightInkColor("#ffff00", FALLBACK_THEME), 0x000000);
  for (const value of [...PROTOTYPE_WORDS, "url(x)", "#fff;background:url(x)", 3, null]) {
    assertEquals(highlightInkColor(value, FALLBACK_THEME), null, String(value));
  }
  // A highlight that is no color draws neither a fill nor an ink of its own.
  const hostile: TextMark[] = [{ from: 0, to: 5, mark: "highlight", value: "__proto__" }];
  const [run] = lineRuns("hello", 0, hostile, FALLBACK_THEME);
  assertEquals([run?.color, run?.highlight], [null, null]);
});

Deno.test("canvas colors: an image paints the highlight behind the run and the run in its ink", () => {
  const block: SceneBlock = {
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 400,
    h: 40,
    title: "",
    text: "say hello",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    marks: [
      { from: 4, to: 9, mark: "highlight", value: "yellow" },
      { from: 0, to: 3, mark: "color", value: "#1a2b3c" },
    ],
  };
  const rich = richLinesOf(block);
  assert(rich !== undefined);
  const body = BLOCK_DRAWINGS.textBlock.textLook(block, FALLBACK_THEME).body;
  assert(body !== null);
  // Each fill records the color it was painted in.
  const painted: string[] = [];
  const context: RichLineContext = {
    font: "",
    fillStyle: "",
    textAlign: "left",
    fillText(text: string) {
      painted.push(`text ${text} ${String(context.fillStyle)}`);
    },
    fillRect() {
      painted.push(`rect ${String(context.fillStyle)}`);
    },
    measureText: (text: string) => ({ width: text.length * 8 }),
  };
  const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;
  paintRichLine(context, rich, { text: "say hello", from: 0, x: 0, y: 0 }, {
    body,
    theme: FALLBACK_THEME,
    hex,
  });
  assertEquals(painted, [
    "text say #1a2b3c",
    `text   ${hex(body.color)}`,
    `rect ${hex(paletteOf("yellow").fill)}`,
    `text hello ${hex(paletteOf("white").ink)}`,
  ]);
});
