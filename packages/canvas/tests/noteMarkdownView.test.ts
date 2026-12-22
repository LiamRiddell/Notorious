/**
 * @module
 * A note's Markdown as the middle drawing reads it (#1742): the markers out, the marks and list
 * lines in their place, every line kept, sums and answered lines as typed, and hostile text drawn
 * as text.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { lineLayout } from "../src/blockSprite/lineLayout.ts";
import { type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { noteTextStyle } from "../src/blocks/note.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { noteMarkdownView } from "../src/noteMarkdownView.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A note of `text`, 320 by 400.
 */
function note(text: string): SceneBlock {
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
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

Deno.test("note view: markers out, marks in, every line kept", () => {
  const view = noteMarkdownView(note("# Plan\nLand **early** on `train`\n\n> quoted\n---"), []);
  assertEquals(view.text, "Plan\nLand early on train\n\nquoted\n");
  assertEquals(view.text.split("\n").length, 5);
  const marks = view.marks ?? [];
  assertEquals(marks.find((mark) => mark.mark === "bold" && mark.from === 0)?.to, 4);
  assert(marks.some((mark) => mark.mark === "bold" && mark.from === 10 && mark.to === 15));
  assert(marks.some((mark) => mark.mark === "highlight" && mark.value === "gray"));
});

Deno.test("note view: list items are list lines, task items have their boxes", () => {
  const view = noteMarkdownView(note("- milk\n  1. eggs\n- [ ] open\n- [x] done"), []);
  assertEquals(view.text, "milk\neggs\n\u2610 open\n\u2611 done");
  assertEquals(view.lines, [
    { line: 0, list: "bullet", indent: 0 },
    { line: 1, list: "ordered", indent: 1 },
  ]);
  assert((view.marks ?? []).some((mark) => mark.mark === "strike" && mark.from === 19));
});

Deno.test("note view: an answered line stays as typed, and every other line is prose (#3938)", () => {
  const text = "flights = 2 * 340\n**not a sum** 5\n- 2 + 3";
  const view = noteMarkdownView(note(text), [
    { line: 0, text: "680", error: false },
    { line: 1, text: "5", error: false },
    { line: 2, text: "5", error: false },
  ]);
  assertEquals(view.text, text);
  // With no answer a sum is a line like any other: its list marker is read.
  assertEquals(noteMarkdownView(note(text), []).text, "flights = 2 * 340\nnot a sum 5\n2 + 3");
});

Deno.test("note view: the block's own text is never changed", () => {
  const block = note("**a**");
  noteMarkdownView(block, []);
  assertEquals(block.text, "**a**");
});

Deno.test("note view: the layout lays the rendered lines out from the card's top", () => {
  const block = note("# Plan\n**a**");
  const look = drawingOf("note").textLook(block, FALLBACK_THEME);
  const layout = lineLayout(block, [], look, noteTextStyle(block, FALLBACK_THEME), FALLBACK_THEME);
  assertEquals(layout.lines.line(0)?.text, "Plan");
  assertEquals(layout.lines.line(1)?.text, "a");
  assert(layout.rich !== undefined, "the marks are drawn");
});

Deno.test("note view: hostile text is drawn as text and a long note is cut", () => {
  for (
    const text of [
      ...TEXT_EDGES,
      ...PROTOTYPE_WORDS,
      "<script>alert(1)</script>",
      "[x](javascript:1)",
    ]
  ) {
    const view = noteMarkdownView(note(text), []);
    assert(typeof view.text === "string");
  }
  for (const size of NUMERIC_EDGES) {
    assert(
      noteMarkdownView(note("**a**"), [{ line: size, text: "1", error: false }]).text.length > 0,
    );
  }
  const long = Array.from({ length: 5_000 }, () => "- **x**").join("\n");
  assertEquals(noteMarkdownView(note(long), []).text.split("\n").length, 400);
});
