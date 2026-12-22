/// <reference lib="dom" />
/**
 * @module
 * The fake board's list lines (#170, ADR-0121): typed and deleted text moves a text block's lines
 * as the board moves them, an insertion naming its lines carries exactly those, and
 * `board.text.list` sets them, refused as the board refuses it.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { checkedText, deletedLines, insertedLines, listedText } from "../harness/fakeMarks.ts";

/**
 * A block of `kind` holding `text`, with `fields` changed.
 */
function block(
  kind: string,
  text: string,
  fields: Partial<SceneBlock> = {},
): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

const LISTED = block("textBlock", "one\ntwo", {
  lines: [{ line: 1, list: "bullet" }],
});

Deno.test("fake lines: a line break typed moves the lines after it, and named lines land", () => {
  const moved = insertedLines(LISTED, 0, "zero\n", undefined);
  assertEquals(typeof moved === "string" ? moved : moved.lines, [{
    line: 2,
    list: "bullet",
  }]);
  const named = insertedLines(LISTED, 7, "\nthree", [{
    line: 1,
    list: "ordered",
  }]);
  assertEquals(typeof named === "string" ? named : named.lines, [
    { line: 1, list: "bullet" },
    { line: 2, list: "ordered" },
  ]);
  // A plain text with no lines named stays as it was.
  assertEquals(
    insertedLines(block("sticky", "a"), 0, "b", undefined),
    block("sticky", "a"),
  );
});

Deno.test("fake lines: a deletion takes the lines whose breaks it took", () => {
  assertEquals(deletedLines(LISTED, 3, 1).lines, undefined);
  assertEquals(deletedLines(LISTED, 0, 1).lines, [{ line: 1, list: "bullet" }]);
});

Deno.test("fake lines: board.text.list sets the lines a run touches, or makes them plain", () => {
  const listed = listedText(LISTED, {
    from: 0,
    to: 7,
    list: "ordered",
    indent: 2,
  });
  assertEquals(typeof listed === "string" ? listed : listed.lines, [
    { line: 0, list: "ordered", indent: 2 },
    { line: 1, list: "ordered", indent: 2 },
  ]);
  const plain = listedText(LISTED, { from: 4, to: 4, list: null });
  assertEquals(typeof plain === "string" ? plain : plain.lines, undefined);
});

Deno.test("fake lines: hostile: what the board refuses, the fake refuses", () => {
  assertEquals(
    listedText(block("sticky", "a"), { from: 0, to: 0, list: "bullet" }),
    "bad_block",
  );
  assertEquals(
    typeof listedText(LISTED, { from: 0, to: 99, list: "bullet" }),
    "string",
  );
  assertEquals(
    typeof listedText(LISTED, { from: -1, to: 0, list: "bullet" }),
    "string",
  );
  assertEquals(
    typeof listedText(LISTED, { from: 0, to: 0, list: "bullet", indent: 5 }),
    "string",
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(
      typeof listedText(LISTED, { from: 0, to: 0, list: word }),
      "string",
      word,
    );
  }
  // Lines named on a kind that takes none, or not lines at all, are refused.
  assertEquals(
    typeof insertedLines(block("sticky", "a"), 1, "\nb", [{
      line: 1,
      list: "bullet",
    }]),
    "string",
  );
  assertEquals(
    typeof insertedLines(LISTED, 0, "x", [{ line: "1", list: "bullet" }]),
    "string",
  );
});

Deno.test("fake lines: board.text.check flips a text block's checklist line and a note's task line", () => {
  const trip = block("textBlock", "Trip\nbook\npay", {
    lines: [{ line: 1, list: "check" }, { line: 2, list: "checked", indent: 1 }],
  });
  const flipped = checkedText(trip, { line: 1 });
  assertEquals(typeof flipped === "string" ? flipped : flipped.lines, [
    { line: 1, list: "checked" },
    { line: 2, list: "checked", indent: 1 },
  ]);
  const opened = checkedText(trip, { line: 2, checked: false });
  assertEquals(typeof opened === "string" ? opened : opened.lines?.[1], {
    line: 2,
    list: "check",
    indent: 1,
  });
  // Already in the state asked for: unchanged.
  assertEquals(checkedText(trip, { line: 1, checked: false }), trip);
  const note = block("note", "Plan\n- [ ] one\n  - [x] two");
  assertEquals(
    checkedText(note, { line: 1 }),
    { ...note, text: "Plan\n- [x] one\n  - [x] two" },
  );
  assertEquals(
    checkedText(note, { line: 2, checked: false }),
    { ...note, text: "Plan\n- [ ] one\n  - [ ] two" },
  );
});

Deno.test("fake lines: hostile: board.text.check refuses what the board refuses", () => {
  const trip = block("textBlock", "Trip\nbook", { lines: [{ line: 1, list: "check" }] });
  assertEquals(typeof checkedText(trip, { line: 0 }), "string");
  assertEquals(typeof checkedText(trip, { line: 9 }), "string");
  assertEquals(typeof checkedText(trip, { line: -1 }), "string");
  assertEquals(typeof checkedText(trip, { line: 1.5 }), "string");
  assertEquals(typeof checkedText(trip, { line: 1, checked: "yes" }), "string");
  assertEquals(checkedText(block("sticky", "- [ ] a"), { line: 0 }), "bad_block");
  assertEquals(typeof checkedText(block("note", "plain"), { line: 0 }), "string");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(typeof checkedText(trip, { line: word }), "string", word);
  }
});
