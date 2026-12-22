/**
 * @module
 * `Board.wordsOf` (#1252): a block's kind, title and text read from those fields alone, the cheap
 * read a replace over every block of a large board needs. It answers what `block(id)` does for
 * those three fields, for ordinary, empty, long and edited text, and answers nothing for ids that
 * are not blocks, including names that look like inherited properties.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "../module.ts";

Deno.test("wordsOf: the kind, the title and the text of a block, as block() reads them", () => {
  const board = Board.create();
  board.addBlock({
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 120,
    title: "Plan",
    text: "a\nb",
  });
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 400, w: 600, h: 400, title: "Space" });
  board.addBlock({ id: "s1", kind: "sticky", x: 800, y: 0, w: 200, h: 200 });
  board.commit();
  for (const id of ["n1", "f1", "s1"]) {
    const block = board.block(id);
    assertEquals(board.wordsOf(id), {
      kind: block?.kind,
      title: block?.title,
      text: block?.text,
    }, id);
  }
  assertEquals(board.wordsOf("s1"), { kind: "sticky", title: "", text: "" });
});

Deno.test("wordsOf: text that was edited, long, or made of emoji reads whole", () => {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  board.insertText("n1", 5, " world");
  board.deleteText("n1", 0, 1);
  board.commit();
  assertEquals(board.wordsOf("n1")?.text, "ello world");
  const long = "x".repeat(50_000);
  board.addBlock({ id: "n2", kind: "note", x: 400, y: 0, w: 320, h: 120, text: long });
  const face = String.fromCodePoint(0x1f600);
  board.addBlock({ id: "n3", kind: "note", x: 800, y: 0, w: 320, h: 120, text: `${face}a${face}` });
  board.commit();
  assertEquals(board.wordsOf("n2")?.text.length, 50_000);
  assertEquals(board.wordsOf("n3")?.text, `${face}a${face}`);
});

Deno.test("wordsOf: the same read while the board keeps its handles, and nothing for what is not a block", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "one" });
    board.addConnector("c1", "n1", "n1");
    board.commit();
    board.indexed(() => assertEquals(board.wordsOf("n1")?.text, "one"));
    for (const id of [...PROTOTYPE_WORDS, "c1", "gone", "", " ", "a b", "../x", "n1 "]) {
      assertEquals(board.wordsOf(id), undefined, id);
    }
    return Promise.resolve();
  });
});
