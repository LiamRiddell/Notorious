/**
 * @module
 * Tests for very long text on the canvas (#469): a note of a million characters (MAX_TEXT) on
 * a card a million units tall (MAX_SIZE) builds its lines a few Pixi Text objects a frame,
 * never all at once, and only the lines in view; a note growing while on screen, a zoom in and
 * out mid-draw and hostile windows and budgets keep every frame within LINE_TEXTS_PER_FRAME.
 */
import { assert, assertEquals } from "@std/assert";
import { Text } from "pixi.js";
import { NO_STYLE } from "@notorious/model/blocks";
import { assertFasterThan, NUMERIC_EDGES } from "#test-kit";
import {
  ALL_LINES_UP_TO,
  type LineWindow,
  type SceneBlock,
} from "../src/blockSprite/spriteTypes.ts";
import { BlockSprite } from "../src/blockSprite/blockSprite.ts";
import { BLOCK_DRAWINGS } from "../src/blocks/registry.ts";
import { layoutLines, MAX_LINE_CHARACTERS, NoteLines } from "../src/noteLayout.ts";
import { LINE_TEXTS_PER_FRAME } from "../src/scene/sceneConstants.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * The longest text and the tallest card a board holds (packages/model/src/limits.ts), which the
 * canvas may not import: it reaches the model only through its block definitions.
 */
const MAX_TEXT = 1_000_000;
const MAX_SIZE = 1e6;

/**
 * A note's text of exactly MAX_TEXT characters, one numbered line after another.
 */
function longText(): string {
  const lines: string[] = [];
  let length = 0;
  for (let index = 0; length < MAX_TEXT; index++) {
    const line = `line ${index} of a very long note`;
    lines.push(line);
    length += line.length + 1;
  }
  return lines.join("\n").slice(0, MAX_TEXT);
}

const LONG_TEXT = longText();

/**
 * A note with its defaults filled in: by default the longest note a board holds.
 */
function note(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "long",
    kind: "note",
    x: 0,
    y: 0,
    w: 400,
    h: MAX_SIZE,
    title: "",
    text: LONG_TEXT,
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * The rows a screen 1,080 pixels tall shows at `zoom` from board y `top`, with the scene's
 * 200 pixel margin above and below.
 */
function screenWindow(top: number, zoom: number): LineWindow {
  return { top: top - 200 / zoom, bottom: top + (1_080 + 200) / zoom };
}

/**
 * The text of every line Text object a sprite holds, in the order built.
 */
function linesOf(sprite: BlockSprite): string[] {
  const lines = sprite.container.children.at(-1);
  return (lines?.children ?? []).flatMap((child) => child instanceof Text ? [child.text] : []);
}

/**
 * How many Text objects the sprite's lines hold.
 */
function textCount(sprite: BlockSprite): number {
  return sprite.container.children.at(-1)?.children.length ?? 0;
}

/**
 * Draws frames as the scene does, each building at most LINE_TEXTS_PER_FRAME Text objects,
 * until the window's lines are built or `limit` frames passed. Answers the frames drawn.
 */
function drawFrames(sprite: BlockSprite, window: LineWindow, limit = 1_000): number {
  let frames = 0;
  while (sprite.owesLines(window) && frames < limit) {
    const before = textCount(sprite);
    const built = sprite.drawLines(window, LINE_TEXTS_PER_FRAME);
    assert(built <= LINE_TEXTS_PER_FRAME, `frame ${frames} built ${built}`);
    assert(textCount(sprite) - before <= LINE_TEXTS_PER_FRAME, `frame ${frames} added too many`);
    frames++;
  }
  return frames;
}

Deno.test("long text: drawing a MAX_TEXT note builds no more than a frame's Text objects", () => {
  assertEquals(LONG_TEXT.length, MAX_TEXT);
  const block = note();
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  const started = performance.now();
  sprite.draw(block, [], FALLBACK_THEME, true);
  const elapsed = performance.now() - started;
  // Before #469 this one call built a Text for each of about 30,000 lines.
  assert(textCount(sprite) <= LINE_TEXTS_PER_FRAME, `${textCount(sprite)} Text objects`);
  assertFasterThan(elapsed, 250, `laying out took ${elapsed} ms`);
  sprite.destroy();
});

Deno.test("long text: a MAX_TEXT note draws its lines in view over frames, each within budget", () => {
  const block = note();
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  sprite.draw(block, [], FALLBACK_THEME, true);
  const window = screenWindow(0, 0.3);
  const frames = drawFrames(sprite, window);
  assert(!sprite.owesLines(window), "every line in view is built");
  assert(frames > 1, "the lines took more than one frame");
  // Only the lines in view are built: a screen's worth, never the whole note.
  const inView = Math.ceil((window.bottom - window.top) / 22) + 2;
  assert(sprite.builtLines <= inView, `${sprite.builtLines} lines built`);
  assertEquals(linesOf(sprite)[0], "line 0 of a very long note");
  sprite.destroy();
});

Deno.test("long text: scrolling down a long note lets go of the lines that left view", () => {
  const block = note();
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  sprite.draw(block, [], FALLBACK_THEME, true);
  const most = Math.ceil((1_080 + 400) / 0.5 / 22) + 2;
  for (const top of [0, 1_000, 50_000, 300_000, 650_000, 2_000]) {
    const window = screenWindow(top, 0.5);
    drawFrames(sprite, window);
    assert(!sprite.owesLines(window), `built at ${top}`);
    assert(sprite.builtLines <= most, `${sprite.builtLines} lines held at ${top}`);
    assertEquals(textCount(sprite), sprite.builtLines, "every dropped line is destroyed");
  }
  // The last window shows the lines around board y 2,000: line 90 starts at 14 + 90 * 22.
  assert(linesOf(sprite).includes("line 90 of a very long note"));
  sprite.destroy();
});

Deno.test("long text: a short note keeps every line, wherever the window is", () => {
  const text = Array.from({ length: ALL_LINES_UP_TO }, (_, index) => `row ${index}`).join("\n");
  const block = note({ text, h: ALL_LINES_UP_TO * 24 + 40 });
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  sprite.draw(block, [], FALLBACK_THEME, true);
  const far = { top: 1e9, bottom: 1e9 + 10 };
  drawFrames(sprite, far);
  assertEquals(sprite.builtLines, ALL_LINES_UP_TO);
  assertEquals(linesOf(sprite).at(-1), `row ${ALL_LINES_UP_TO - 1}`);
  sprite.destroy();
});

Deno.test("long text: a note growing while on screen draws its latest text, within budget", () => {
  let text = "";
  const sprite = new BlockSprite(note({ text }), BLOCK_DRAWINGS.note, FALLBACK_THEME);
  const window = screenWindow(0, 1);
  // Each keystroke (here a pasted block of lines) draws the block again mid-build.
  for (let keystroke = 0; keystroke < 40; keystroke++) {
    text += Array.from({ length: 50 }, (_, index) => `k${keystroke} ${index}`).join("\n") + "\n";
    const block = note({ text });
    sprite.draw(block, [], FALLBACK_THEME, true);
    assertEquals(textCount(sprite), 0, "a new text starts from nothing");
    const built = sprite.drawLines(window, LINE_TEXTS_PER_FRAME);
    assert(built <= LINE_TEXTS_PER_FRAME);
  }
  drawFrames(sprite, window);
  assertEquals(linesOf(sprite)[0], "k0 0");
  assert(!sprite.owesLines(window));
  sprite.destroy();
});

Deno.test("long text: zooming in and out mid-draw keeps every frame within budget", () => {
  const block = note();
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  sprite.draw(block, [], FALLBACK_THEME, true);
  const zooms = [0.3, 4, 0.31, 1, 0.5, 2, 0.3, 8];
  for (const [step, zoom] of zooms.entries()) {
    const window = screenWindow(step * 3_000, zoom);
    const built = sprite.drawLines(window, LINE_TEXTS_PER_FRAME);
    assert(built <= LINE_TEXTS_PER_FRAME, `zoom ${zoom} built ${built}`);
    assertEquals(textCount(sprite), sprite.builtLines * 1);
  }
  // Zooming out past the text level draws no text: every line is let go, and none is owed.
  sprite.draw(block, [], FALLBACK_THEME, false);
  assertEquals(textCount(sprite), 0);
  assert(!sprite.owesLines(screenWindow(0, 0.2)));
  // Back in, the lines are built again, a frame's worth at a time.
  sprite.draw(block, [], FALLBACK_THEME, true);
  const window = screenWindow(0, 0.3);
  assert(drawFrames(sprite, window) > 1);
  assert(!sprite.owesLines(window));
  sprite.destroy();
});

Deno.test("long text: a line with a result takes two Text objects, never past the budget", () => {
  const text = Array.from({ length: 400 }, (_, index) => `x = ${index}`).join("\n");
  const results = Array.from(
    { length: 400 },
    (_, line) => ({ line, text: `${line}`, error: false }),
  );
  const block = note({ text, h: 400 * 22 + 40 });
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  sprite.draw(block, results, FALLBACK_THEME, true);
  const window = screenWindow(0, 1);
  // A budget of one cannot build a line with its result, and builds nothing rather than more.
  assertEquals(sprite.drawLines(window, 1), 0);
  assertEquals(sprite.drawLines(window, 3), 2);
  assertEquals(sprite.drawLines(window, LINE_TEXTS_PER_FRAME), LINE_TEXTS_PER_FRAME);
  drawFrames(sprite, window);
  assertEquals(textCount(sprite), sprite.builtLines * 2);
  sprite.destroy();
});

Deno.test("long text: hostile budgets build nothing, and hostile windows build no long lines", () => {
  const block = note();
  const sprite = new BlockSprite(block, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  sprite.draw(block, [], FALLBACK_THEME, true);
  for (const budget of [...NUMERIC_EDGES.filter((value) => !(value > 0)), Infinity, NaN]) {
    assertEquals(sprite.drawLines(screenWindow(0, 1), budget), 0, `budget ${budget}`);
  }
  for (const edge of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))) {
    const window = { top: edge, bottom: edge };
    assertEquals(sprite.drawLines(window, LINE_TEXTS_PER_FRAME), 0, `window ${edge}`);
    assert(!sprite.owesLines(window));
    assertEquals(sprite.drawLines({ top: 0, bottom: edge }, LINE_TEXTS_PER_FRAME), 0);
  }
  // A window above or below the card holds none of its lines.
  assert(!sprite.owesLines({ top: -5_000, bottom: -10 }));
  assert(!sprite.owesLines({ top: MAX_SIZE + 10, bottom: MAX_SIZE + 5_000 }));
  // Collapsed, the note draws no lines at all.
  sprite.draw(note({ collapsed: true }), [], FALLBACK_THEME, true);
  assert(!sprite.owesLines(screenWindow(0, 1)));
  sprite.destroy();
});

Deno.test("note lines: a million character line is cut to MAX_LINE_CHARACTERS", () => {
  const line = "x".repeat(MAX_TEXT);
  const lines = new NoteLines(line, [], 10, 1e9);
  assertEquals(lines.count, 1);
  assertEquals(lines.line(0)?.text.length, MAX_LINE_CHARACTERS);
  assert(lines.line(0)?.text.endsWith("…"));
  assertEquals(lines.line(1), undefined);
  assertEquals(lines.line(-1), undefined);
  // A wide sprite draws it as one cut line.
  const wide = note({ text: line, w: MAX_SIZE, h: 200 });
  const sprite = new BlockSprite(wide, BLOCK_DRAWINGS.note, FALLBACK_THEME);
  sprite.draw(wide, [], FALLBACK_THEME, true);
  drawFrames(sprite, screenWindow(0, 1));
  assertEquals(linesOf(sprite).map((text) => text.length), [MAX_LINE_CHARACTERS]);
  sprite.destroy();
});

Deno.test("note lines: only the lines that fit are found, however many the text holds", () => {
  const text = "\n".repeat(MAX_TEXT);
  const started = performance.now();
  const lines = new NoteLines(text, [], 5, 20);
  assertFasterThan(performance.now() - started, 50, "five lines of a million are found at once");
  assertEquals(lines.count, 5);
  assertEquals(lines.line(4), { text: "", result: undefined });
  assertEquals(new NoteLines(text, [], Infinity, 20).count, MAX_TEXT + 1);
});

Deno.test("note lines: hostile line and character counts lay out nothing broken", () => {
  for (const edge of NUMERIC_EDGES) {
    const lines = layoutLines("a long first line\nsecond", [], edge, edge);
    const expected = edge === Infinity ? 2 : Number.isNaN(edge) ? 0 : Math.max(0, Math.floor(edge));
    assertEquals(lines.length, Math.min(2, expected), `lines ${edge}`);
    for (const line of lines) {
      assert(line.text.length <= MAX_LINE_CHARACTERS, `characters ${edge}`);
    }
  }
  assertEquals(layoutLines("abc", [], 1, Infinity), [{ text: "abc", result: undefined }]);
  assertEquals(layoutLines("abc", [], 1, NaN), [{ text: "a…", result: undefined }]);
});
