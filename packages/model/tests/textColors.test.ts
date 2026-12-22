/**
 * @module
 * Text colors and highlights on two replicas at once (#211, ADR-0121): a color and a highlight
 * set over overlapping runs while the other replica types inside and at the end of them, two
 * colors set over one run at once, and a color taken away while the other replica types into it,
 * each merging so both replicas read the same text and the same marks. The highlight colors and
 * the ink drawn on a highlight are checked here too, prototype names and CSS refused.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BOARD_COLORS,
  CrdtDocument,
  HIGHLIGHT_COLORS,
  highlightInk,
  isHighlightColor,
} from "../module.ts";

/**
 * A board holding two text blocks, each with `text`.
 */
function boardWith(text: string): Board {
  const board = Board.create();
  board.addBlock({ id: "t1", kind: "textBlock", x: 0, y: 0, w: 180, h: 42, text });
  board.addBlock({ id: "p1", kind: "textBlock", x: 300, y: 0, w: 200, h: 200, text });
  board.commit();
  return board;
}

/**
 * Two replicas of one board: the second made from the first's history.
 */
function replicas(text: string): [Board, Board] {
  const first = boardWith(text);
  const second = CrdtDocument.create();
  second.import(first.document.exportSnapshot());
  return [first, Board.open(second)];
}

/**
 * Brings two replicas level, each taking the other's changes, and checks they agree on the
 * block's text and marks; answers the marks.
 */
function synced(left: Board, right: Board, id: string) {
  left.commit();
  right.commit();
  left.document.import(right.document.exportSince(null));
  right.document.import(left.document.exportSince(null));
  assertEquals(left.block(id)?.text, right.block(id)?.text, "the same text");
  assertEquals(left.block(id)?.marks, right.block(id)?.marks, "the same marks");
  assertEquals(
    left.document.exportCanonicalSnapshot(),
    right.document.exportCanonicalSnapshot(),
    "the same document",
  );
  return left.block(id)?.marks ?? [];
}

Deno.test("text colors: a color and a highlight set while the other replica types converge", () => {
  const [left, right] = replicas("hello world");
  left.markText("t1", 0, 5, "color", "red");
  left.markText("t1", 3, 9, "highlight", "yellow");
  // At once, the other replica types inside the colored run and at the end of the highlight.
  right.insertText("t1", 2, "XX");
  right.insertText("t1", 11, "!");
  const marks = synced(left, right, "t1");
  assertEquals(left.block("t1")?.text, "heXXllo wor!ld");
  // Typing inside a run takes its marks; the color covers what was typed into it.
  assert(
    marks.some((mark) => mark.mark === "color" && mark.from === 0 && mark.to === 7),
    JSON.stringify(marks),
  );
  assert(marks.some((mark) => mark.mark === "highlight" && mark.value === "yellow"));
});

Deno.test("text colors: two colors set over one run at once agree on one", () => {
  const [left, right] = replicas("hello world");
  left.markText("p1", 0, 11, "highlight", "yellow");
  right.markText("p1", 3, 8, "highlight", "light_blue");
  right.markText("p1", 0, 5, "color", "#1a2b3c");
  const marks = synced(left, right, "p1");
  // Every character holds one highlight, from one of the two writers; the color is kept.
  const highlights = marks.filter((mark) => mark.mark === "highlight");
  assert(highlights.length > 0);
  for (const mark of highlights) {
    assert(mark.value === "yellow" || mark.value === "light_blue", String(mark.value));
  }
  assert(marks.some((mark) => mark.mark === "color" && mark.value === "#1a2b3c"));
});

Deno.test("text colors: a color taken away while the other replica types into it converges", () => {
  const [left, right] = replicas("hello world");
  left.markText("t1", 0, 11, "color", "blue");
  left.commit();
  right.document.import(left.document.exportSince(null));
  // One takes the color off "world" while the other types at its end and deletes in it.
  left.markText("t1", 6, 11, "color", null);
  right.insertText("t1", 11, " again");
  right.deleteText("t1", 7, 2);
  synced(left, right, "t1");
  assertEquals(left.block("t1")?.text, "hello wld again");
});

Deno.test("text colors: the highlight colors and their ink, prototype names and CSS refused", () => {
  for (const name of HIGHLIGHT_COLORS) {
    assert(BOARD_COLORS.includes(name), name);
    assert(isHighlightColor(name), name);
    // On a highlight color the ink is the one a card draws on white: the theme's own text.
    assertEquals(highlightInk(name), { palette: "white" });
  }
  assertEquals(highlightInk("dark_blue"), { palette: "dark_blue" });
  assertEquals(highlightInk("#000000"), { custom: "#ffffff" });
  assertEquals(highlightInk("#ffffff"), { custom: "#000000" });
  for (const value of [...PROTOTYPE_WORDS, "Yellow", "#fff;background:url(x)", "", 3, null]) {
    assertEquals(isHighlightColor(value), false, String(value));
    assertEquals(highlightInk(value), null, String(value));
  }
  // The board refuses what is no color as a highlight, as it refuses it as a color.
  const board = boardWith("hello");
  for (const value of [...PROTOTYPE_WORDS, "#fff;background:url(x)"]) {
    let refused = false;
    try {
      board.markText("t1", 0, 5, "highlight", value);
    } catch {
      refused = true;
    }
    assert(refused, value);
  }
  assertEquals(board.block("t1")?.marks ?? [], []);
});
