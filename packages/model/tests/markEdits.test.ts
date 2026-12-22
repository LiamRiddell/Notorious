/**
 * @module
 * Marks moved by text edits without the CRDT (#170, ADR-0121): what a page shows and a story's board
 * holds once text is typed, deleted or formatted, checked against the board itself.
 */
import { assertEquals } from "@std/assert";
import { Board } from "../module.ts";
import {
  joinMarks,
  marksAfterDelete,
  marksAfterFormat,
  marksAfterInsert,
  sameMarks,
  type TextMark,
} from "../blocks.ts";

/**
 * A text block holding `text` with `marks`, on a board of its own.
 */
function boardOf(text: string, marks: readonly TextMark[]): Board {
  const board = Board.create();
  board.addBlock({
    id: "t",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 100,
    h: 40,
    text,
    marks: [...marks],
  });
  return board;
}

/**
 * The marks the board holds for the text block.
 */
function held(board: Board): readonly TextMark[] {
  return board.block("t")?.marks ?? [];
}

const MARKS: readonly TextMark[] = [
  { from: 0, to: 3, mark: "bold" },
  { from: 4, to: 7, mark: "strike" },
  { from: 2, to: 6, mark: "link", value: "https://x.y" },
  { from: 8, to: 10, mark: "italic" },
];

Deno.test("mark edits: an insertion moves marks as the board does, everywhere in the text", () => {
  for (let at = 0; at <= 10; at++) {
    const board = boardOf("0123456789", MARKS);
    board.insertText("t", at, "ab");
    assertEquals(marksAfterInsert(MARKS, at, 2), held(board), `inserted at ${at}`);
    const exact = boardOf("0123456789", MARKS);
    exact.insertText("t", at, "ab", { marks: [{ from: 1, to: 2, mark: "underline" }] });
    assertEquals(
      marksAfterInsert(MARKS, at, 2, [{ from: 1, to: 2, mark: "underline" }]),
      held(exact),
      `inserted exactly at ${at}`,
    );
  }
});

Deno.test("mark edits: a deletion and a format move marks as the board does", () => {
  for (let at = 0; at < 10; at++) {
    for (const length of new Set([1, 3, 10 - at].filter((each) => each <= 10 - at))) {
      const board = boardOf("0123456789", MARKS);
      board.deleteText("t", at, length);
      assertEquals(marksAfterDelete(MARKS, at, length), held(board), `deleted ${length} at ${at}`);
    }
  }
  const board = boardOf("0123456789", MARKS);
  board.markText("t", 1, 9, "bold", null);
  board.markText("t", 5, 9, "italic", true);
  const formatted = marksAfterFormat(
    marksAfterFormat(MARKS, 1, 9, "bold", null),
    5,
    9,
    "italic",
    true,
  );
  assertEquals(formatted, held(board));
});

Deno.test("mark edits: runs side by side of one value join; empty runs go", () => {
  assertEquals(
    joinMarks([
      { from: 3, to: 5, mark: "bold" },
      { from: 0, to: 3, mark: "bold" },
      { from: 5, to: 5, mark: "italic" },
      { from: 0, to: 2, mark: "link", value: "https://a.b" },
      { from: 2, to: 4, mark: "link", value: "https://c.d" },
    ]),
    [
      { from: 0, to: 2, mark: "link", value: "https://a.b" },
      { from: 0, to: 5, mark: "bold" },
      { from: 2, to: 4, mark: "link", value: "https://c.d" },
    ],
  );
  assertEquals(
    sameMarks([{ from: 0, to: 2, mark: "bold" }, { from: 2, to: 4, mark: "bold" }], [
      { from: 0, to: 4, mark: "bold" },
    ]),
    true,
  );
  assertEquals(sameMarks([{ from: 0, to: 2, mark: "bold" }], []), false);
});
