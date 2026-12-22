/**
 * @module
 * A text block's checklist (#1740, ADR-0453, board schema 5): a line's list format may be `check`
 * or `checked`, drawn with a box, written to Markdown as a task line, read back from the board,
 * and refused by name when it is no list.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { LIST_STYLES } from "@notorious/protocol";
import { Board } from "@notorious/model";
import { cardMarkdown, isListStyle, listItems, listMarker, markdownListStart } from "../blocks.ts";

Deno.test("checklist: the styles are four, and a prototype name is none of them", () => {
  assertEquals([...LIST_STYLES], ["bullet", "ordered", "check", "checked"]);
  for (const word of PROTOTYPE_WORDS) assertEquals(isListStyle(word), false, word);
  assertEquals(isListStyle("checked"), true);
});

Deno.test("checklist: a box for each state, and Markdown starts as task lines", () => {
  assertEquals(listMarker({ list: "check", indent: 0, number: 0 }), "\u2610");
  assertEquals(listMarker({ list: "checked", indent: 2, number: 0 }), "\u2611");
  assertEquals(markdownListStart("check", 0), "- [ ] ");
  assertEquals(markdownListStart("checked", 0), "- [x] ");
  assertEquals(markdownListStart("ordered", 3), "3. ");
  assertEquals(markdownListStart("bullet", 0), "- ");
});

Deno.test("checklist: a check line is no number and ends a numbered run's count at its level", () => {
  const items = listItems(
    [
      { line: 0, list: "ordered" },
      { line: 1, list: "check" },
      { line: 2, list: "ordered" },
    ],
    3,
  );
  assertEquals(items.map((item) => item?.number), [1, 0, 1]);
});

Deno.test("checklist: the Markdown export writes task lines, the same as a note's", () => {
  const written = cardMarkdown({
    title: "",
    text: "Book\nPay\nPack",
    marks: [],
    lines: [{ line: 0, list: "check" }, { line: 1, list: "checked", indent: 1 }],
  }, []);
  assertEquals(written, "- [ ] Book\n   - [x] Pay\nPack\n");
});

Deno.test("checklist: a text block holds the style and reads it back; a note refuses it", () => {
  const board = Board.create();
  board.addBlock({ id: "t1", kind: "textBlock", x: 0, y: 0, w: 200, h: 80, text: "a\nb" });
  board.addBlock({ id: "n1", kind: "note", x: 300, y: 0, w: 320, h: 120, text: "a" });
  board.setList("t1", 0, 0, "check");
  board.setList("t1", 2, 2, "checked");
  assertEquals(board.block("t1")?.lines, [
    { line: 0, list: "check" },
    { line: 1, list: "checked" },
  ]);
  assertThrows(() => board.setList("n1", 0, 0, "check"));
});
