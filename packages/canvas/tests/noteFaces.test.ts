/**
 * @module
 * A note's two faces on the canvas (#1875, note.md question 1): its prose in the canvas face at
 * `text-body` 15 and its sums in mono at `text-mono` 14, on the same 24 rows as its card, a line
 * keeping its face whatever it holds.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { lineLayout } from "../src/blockSprite/lineLayout.ts";
import { type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { noteTextStyle } from "../src/blocks/note.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { lineFace } from "../src/noteLayout.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A note of `text` and `style`, 320 by 400.
 */
function note(text: string, style: SceneBlock["style"] = NO_STYLE): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 400,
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

/**
 * The face and size each line of `block` is drawn in, with its results.
 */
function faces(block: SceneBlock, results: Parameters<typeof lineLayout>[1] = []) {
  const look = drawingOf("note").textLook(block, FALLBACK_THEME);
  const body = look.body;
  assert(body !== null);
  const layout = lineLayout(block, results, look, body, FALLBACK_THEME);
  const drawn: { text: string; family: string; size: number }[] = [];
  for (let index = 0; index < layout.lines.count; index++) {
    const line = layout.lines.line(index);
    if (line === undefined) continue;
    const face = lineFace(body, line);
    drawn.push({ text: line.text, family: face.fontFamily, size: face.fontSize });
  }
  return { drawn, lineHeight: layout.lineHeight };
}

Deno.test("note faces: prose in the canvas face at 15, sums in mono at 14, rows of 24", () => {
  const { drawn, lineHeight } = faces(
    note("We land early\nflights = 2 * 340\n- milk\n- 2 + 3\nTotal of it all"),
    [
      { line: 1, text: "680", error: false },
      { line: 3, text: "5", error: false },
      { line: 4, text: "685", error: false },
    ],
  );
  assertEquals(lineHeight, 24, "the card's 24 row");
  const sans = FALLBACK_THEME.fontCanvas;
  const mono = FALLBACK_THEME.fontCanvasMono;
  assertEquals(drawn.map((line) => [line.family, line.size]), [
    [sans, 15],
    [mono, 14],
    [sans, 15],
    [mono, 14],
    [mono, 14],
  ], "only a line Solve answered is a sum, whatever it says or holds (#3938)");
});

Deno.test("note faces: a note sized larger keeps its sums in step, and a named font its prose", () => {
  const big = noteTextStyle(note("", { fontSize: 30 }), FALLBACK_THEME);
  assertEquals(big.fontSize, 30);
  assertEquals(big.expressions?.fontSize, 28);
  const named = noteTextStyle(note("", { fontFamily: "serif" }), FALLBACK_THEME);
  assert(named.fontFamily !== FALLBACK_THEME.fontCanvasMono, "prose in the named face");
  assertEquals(named.expressions?.fontFamily, FALLBACK_THEME.fontCanvasMono, "sums stay mono");
  // A size that is no size never reaches the face as one.
  for (const fontSize of NUMERIC_EDGES) {
    const size = noteTextStyle(note("", { fontSize }), FALLBACK_THEME).expressions?.fontSize;
    assert(size !== undefined && Number.isFinite(size) && size >= 1, `${fontSize}`);
  }
});

Deno.test("note faces: hostile lines keep a face and never reach the style as anything else", () => {
  for (const text of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "<script>1</script>", "٣ + ٤"]) {
    const { drawn } = faces(note(text));
    for (const line of drawn) {
      assert(
        line.family === FALLBACK_THEME.fontCanvas || line.family === FALLBACK_THEME.fontCanvasMono,
        JSON.stringify(text),
      );
    }
  }
  // A style that names no face for sums, any other kind's, draws every line in its own face.
  const { expressions: _left, ...plain } = noteTextStyle(note(""), FALLBACK_THEME);
  const sum = { text: "2 + 2", result: { line: 0, text: "4", error: false } };
  assertEquals(lineFace(plain, sum), plain);
});
