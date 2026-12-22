/**
 * @module
 * Prose rests as text in the canvas's middle drawing (#3938): a line with digits, quotation marks
 * or an operator that Solve gave no result is drawn in the note's prose face, and only a line
 * Solve answered takes the mono face of a sum, against the corpus every note decision shares
 * (`tools/noteCorpus.ts`). Boundary: no results, a result past the last line. Hostile: prototype
 * words and a line of only operators.
 */
import { assert, assertEquals } from "@std/assert";
import { CALCULATION_NOTES, PROSE_LINES, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { lineLayout } from "../src/blockSprite/lineLayout.ts";
import { type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { noteTextStyle } from "../src/blocks/note.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { noteMarkdownView } from "../src/noteMarkdownView.ts";
import { lineFace, type LineResult } from "../src/noteLayout.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A note of `text`, 320 wide and tall enough for every line.
 */
function note(text: string): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 100_000,
    title: "",
    text,
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * The font family each line of `text` is drawn in, given `results`.
 */
function families(text: string, results: readonly LineResult[]): string[] {
  const block = note(text);
  const look = drawingOf("note").textLook(block, FALLBACK_THEME);
  const body = noteTextStyle(block, FALLBACK_THEME);
  const layout = lineLayout(block, results, look, body, FALLBACK_THEME);
  const drawn: string[] = [];
  for (let index = 0; index < layout.lines.count; index++) {
    const line = layout.lines.line(index);
    if (line !== undefined) drawn.push(lineFace(body, line).fontFamily);
  }
  return drawn;
}

Deno.test("note prose: every line of the corpus is drawn in the prose face with no result", () => {
  assert(PROSE_LINES.length >= 150);
  const drawn = families(PROSE_LINES.join("\n"), []);
  assertEquals(drawn.length, PROSE_LINES.length);
  assert(drawn.every((family) => family === FALLBACK_THEME.fontCanvas), "prose is sans");
});

Deno.test("note prose: every real calculation is drawn in the mono face when Solve answered it", () => {
  for (const text of CALCULATION_NOTES) {
    const lines = text.split("\n");
    const results = lines.flatMap((line, index) =>
      line.trim() === "" || line.startsWith("#") ? [] : [{ line: index, text: "1", error: false }]
    );
    const drawn = families(text, results);
    results.forEach(({ line }) => assertEquals(drawn[line], FALLBACK_THEME.fontCanvasMono, text));
  }
});

Deno.test("note prose: the middle drawing reads prose as Markdown and leaves an answered line as typed", () => {
  const view = noteMarkdownView(note('- Free, AGPL-3.0\n"quoted" **bold** 55\n2 * 3'), [
    { line: 2, text: "6", error: false },
  ]);
  assertEquals(view.text, 'Free, AGPL-3.0\n"quoted" bold 55\n2 * 3');
  for (const line of PROSE_LINES) assert(noteMarkdownView(note(line), []).text !== undefined, line);
});

Deno.test("note prose: boundary and hostile text draws without a crash", () => {
  assert(families("", []).every((family) => family === FALLBACK_THEME.fontCanvas));
  assertEquals(families("2 + 2", [{ line: 9, text: "4", error: false }]), [
    FALLBACK_THEME.fontCanvas,
  ]);
  for (const word of PROTOTYPE_WORDS) assert(families(word, []).length === 1, word);
  assertEquals(families("+*/^=%$", []), [FALLBACK_THEME.fontCanvas]);
});
