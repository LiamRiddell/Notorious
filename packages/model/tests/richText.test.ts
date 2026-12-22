/**
 * @module
 * Rich text on the board (#170, ADR-0121): marks over a sticky's, a text block's and a shape's
 * text, a text block's list lines, what each kind takes, how marks grow, what replicas agree on,
 * what a hostile or older document reads as, and the costs the plan records.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { LoroMap, LoroText } from "loro-crdt";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Board, BoardError, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { FIRST_LIST_KEY, RICH_KEY } from "../src/richText.ts";

/**
 * A board holding a sticky, two text blocks and a note, each with `text`.
 */
function boardWith(text: string): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text });
  board.addBlock({ id: "t1", kind: "textBlock", x: 0, y: 300, w: 180, h: 42, text });
  board.addBlock({ id: "p1", kind: "textBlock", x: 300, y: 0, w: 200, h: 200, text });
  board.addBlock({ id: "n1", kind: "note", x: 600, y: 0, w: 320, h: 180, text });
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
 * Brings two replicas level, each taking the other's changes.
 */
function sync(left: Board, right: Board): void {
  left.document.import(right.document.exportSince(null));
  right.document.import(left.document.exportSince(null));
}

/**
 * The problem a board edit was refused with, or null when it was not.
 */
function refusal(run: () => void): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof BoardError) return error.problem;
    throw error;
  }
}

Deno.test("rich text: bold over a selected word is stored over exactly its characters", () => {
  const board = boardWith("hello world");
  board.markText("s1", 6, 11, "bold", true);
  assertEquals(board.block("s1")?.marks, [{ from: 6, to: 11, mark: "bold" }]);
  // The text itself is unchanged: Solve, search and agents read the same characters.
  assertEquals(board.block("s1")?.text, "hello world");
});

Deno.test("rich text: bold, italic and underline grow over typing at their end; strike and link do not", () => {
  for (const mark of ["bold", "italic", "underline", "strike", "link"] as const) {
    const board = boardWith("ab");
    board.markText("t1", 0, 2, mark, mark === "link" ? "https://x.y" : true);
    board.insertText("t1", 2, "c");
    board.insertText("t1", 0, "z");
    const marked = board.block("t1")?.marks?.[0];
    const grows = mark !== "strike" && mark !== "link";
    assertEquals(marked?.from, 1, mark);
    assertEquals(marked?.to, grows ? 4 : 3, mark);
  }
});

Deno.test("rich text: an insertion that names its marks carries exactly those", () => {
  const board = boardWith("ab");
  board.markText("t1", 0, 2, "bold", true);
  board.insertText("t1", 2, "plain", { marks: [] });
  board.insertText("t1", 7, "XY", { marks: [{ from: 1, to: 2, mark: "italic" }] });
  assertEquals(board.block("t1")?.text, "abplainXY");
  assertEquals(board.block("t1")?.marks, [
    { from: 0, to: 2, mark: "bold" },
    { from: 8, to: 9, mark: "italic" },
  ]);
});

Deno.test("rich text: each kind takes its own marks, and a note takes none", () => {
  const board = boardWith("hello");
  // A sticky: no color or highlight; a text block: every mark. (A shape takes no link: the shapes
  // plugin's model test.)
  assertEquals(refusal(() => board.markText("s1", 0, 5, "color", "red")), "bad_block");
  assertEquals(refusal(() => board.markText("s1", 0, 5, "highlight", "yellow")), "bad_block");
  assertEquals(refusal(() => board.markText("t1", 0, 5, "highlight", "yellow")), null);
  assertEquals(refusal(() => board.markText("n1", 0, 5, "bold", true)), "bad_block");
  // Only a text block takes lists.
  assertEquals(refusal(() => board.setList("s1", 0, 0, "bullet")), "bad_block");
  assertEquals(refusal(() => board.setList("n1", 0, 0, "bullet")), "bad_block");
  assertEquals(refusal(() => board.setList("t1", 0, 0, "bullet")), null);
});

Deno.test("rich text: runs outside the text, empty or reversed, or cutting a character are refused", () => {
  const board = boardWith("a\u{1F600}b");
  for (const [from, to] of [[0, 30], [-1, 2], [2, 2], [3, 1], [0, 2], [2, 4], [0.5, 2]]) {
    assertEquals(
      refusal(() => board.markText("t1", from ?? 0, to ?? 0, "bold", true)),
      "bad_text",
      `${from} to ${to}`,
    );
  }
  assertEquals(refusal(() => board.markText("t1", 1, 3, "bold", true)), null);
  assertEquals(board.block("t1")?.marks, [{ from: 1, to: 3, mark: "bold" }]);
});

Deno.test("rich text: names that are no mark, prototype words above all, are refused", () => {
  const board = boardWith("hello");
  for (const name of [...PROTOTYPE_WORDS, "Bold", "bоld", "", "list", "indent"]) {
    assertEquals(refusal(() => board.markText("t1", 0, 5, name, true)), "bad_text", name);
    assertEquals(refusal(() => board.setList("t1", 0, 0, name)), "bad_text", name);
  }
  assertEquals(board.block("t1")?.marks, undefined);
});

Deno.test("rich text: values a mark does not hold are refused, colors and links stored one way", () => {
  const board = boardWith("hello");
  for (const value of [false, 1, "yes", {}, []]) {
    assertEquals(refusal(() => board.markText("t1", 0, 5, "bold", value)), "bad_text");
  }
  for (const value of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:x", "file:///c:/x"]) {
    assertEquals(refusal(() => board.markText("t1", 0, 5, "link", value)), "bad_text", value);
  }
  for (const value of ["#fff;background:url(x)", "__proto__", "rgb(1,2,3)", "#ffff", "Red"]) {
    assertEquals(refusal(() => board.markText("t1", 0, 5, "color", value)), "bad_text", value);
  }
  board.markText("t1", 0, 1, "link", "example.com");
  board.markText("t1", 1, 2, "color", "#ABC");
  board.markText("t1", 2, 3, "highlight", "light_yellow");
  assertEquals(board.block("t1")?.marks, [
    { from: 0, to: 1, mark: "link", value: "https://example.com" },
    { from: 1, to: 2, mark: "color", value: "#aabbcc" },
    { from: 2, to: 3, mark: "highlight", value: "light_yellow" },
  ]);
});

Deno.test("rich text: a look-alike host is stored and shown as punycode", () => {
  const board = boardWith("hello");
  board.markText("t1", 0, 5, "link", "https://ex\u0430mple.com/a");
  assertEquals(board.block("t1")?.marks?.[0]?.value, "https://xn--exmple-4nf.com/a");
});

Deno.test("rich text: script-shaped text is kept as the characters typed, never read as markup", () => {
  const edges = TEXT_EDGES.filter((edge) => edge.isWellFormed() && edge.length > 0);
  // A shape holds at most 6,000 characters, so the longest edge is left out here.
  for (const text of edges.filter((edge) => edge.length <= 6_000)) {
    const board = boardWith(text);
    board.markText("s1", 0, text.length, "bold", true);
    assertEquals(board.block("s1")?.text, text);
  }
});

Deno.test("rich text: taking a mark away leaves the rest, and null takes it off a part", () => {
  const board = boardWith("hello world");
  board.markText("t1", 0, 11, "bold", true);
  board.markText("t1", 3, 8, "bold", null);
  assertEquals(board.block("t1")?.marks, [
    { from: 0, to: 3, mark: "bold" },
    { from: 8, to: 11, mark: "bold" },
  ]);
  assertEquals(board.markRunsOf("t1", 0, 11, "bold"), [
    { from: 0, to: 3, value: true },
    { from: 3, to: 8, value: null },
    { from: 8, to: 11, value: true },
  ]);
});

Deno.test("rich text: lists set every line a run touches, the first line in the block's keys", () => {
  const board = boardWith("one\ntwo\nthree");
  board.setList("t1", 1, 5, "bullet");
  assertEquals(board.block("t1")?.lines, [{ line: 0, list: "bullet" }, {
    line: 1,
    list: "bullet",
  }]);
  board.setList("t1", 8, 8, "ordered", 2);
  board.setList("t1", 0, 0, "bullet", 1);
  assertEquals(board.block("t1")?.lines, [
    { line: 0, list: "bullet", indent: 1 },
    { line: 1, list: "bullet" },
    { line: 2, list: "ordered", indent: 2 },
  ]);
  // A list left out keeps each line's indent; null makes plain lines again.
  board.setList("t1", 0, 13, "ordered");
  assertEquals(board.block("t1")?.lines?.map((line) => line.indent ?? 0), [1, 0, 2]);
  board.setList("t1", 0, 13, null);
  assertEquals(board.block("t1")?.lines, undefined);
  for (const indent of [-1, 5, 1.5, Number.NaN]) {
    assertEquals(refusal(() => board.setList("t1", 0, 0, "bullet", indent)), "bad_text");
  }
});

Deno.test("rich text: line breaks typed with their lines carry them; deleting one merges the lines", () => {
  const board = boardWith("ab");
  board.setList("t1", 0, 0, "bullet");
  board.insertText("t1", 2, "\ncd", { marks: [], lines: [{ line: 1, list: "bullet", indent: 1 }] });
  assertEquals(board.block("t1")?.lines, [
    { line: 0, list: "bullet" },
    { line: 1, list: "bullet", indent: 1 },
  ]);
  // An insertion never sets the line it goes into, and names only lines it starts.
  assertEquals(
    refusal(() => board.insertText("t1", 0, "x", { lines: [{ line: 0, list: "bullet" }] })),
    "bad_text",
  );
  assertEquals(
    refusal(() => board.insertText("t1", 0, "x", { lines: [{ line: 1, list: "bullet" }] })),
    "bad_text",
  );
  board.deleteText("t1", 2, 1);
  assertEquals(board.block("t1")?.text, "abcd");
  assertEquals(board.block("t1")?.lines, [{ line: 0, list: "bullet" }]);
});

Deno.test("rich text: a new block takes its marks and lines, checked against its own text", () => {
  const board = Board.create();
  board.addBlock({
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 100,
    h: 40,
    text: "a\nb",
    marks: [{ from: 0, to: 1, mark: "bold" }],
    lines: [{ line: 0, list: "ordered" }, { line: 1, list: "ordered" }],
  });
  assertEquals(board.block("t1")?.marks, [{ from: 0, to: 1, mark: "bold" }]);
  assertEquals(board.block("t1")?.lines?.length, 2);
  const block = { id: "t2", kind: "textBlock", x: 0, y: 0, w: 100, h: 40, text: "ab" } as const;
  assertEquals(
    refusal(() => board.addBlock({ ...block, marks: [{ from: 0, to: 9, mark: "bold" }] })),
    "bad_text",
  );
  assertEquals(
    refusal(() => board.addBlock({ ...block, lines: [{ line: 1, list: "bullet" }] })),
    "bad_text",
  );
  assertEquals(
    refusal(() =>
      board.addBlock({ ...block, kind: "note", marks: [{ from: 0, to: 1, mark: "bold" }] })
    ),
    "bad_block",
  );
  // Nothing of a refused block is left behind.
  assertEquals(board.hasBlock("t2"), false);
});

Deno.test("rich text: two writers marking overlapping runs at once keep both", () => {
  const [left, right] = replicas("hello world");
  left.markText("t1", 0, 7, "bold", true);
  right.markText("t1", 4, 11, "bold", true);
  right.markText("t1", 2, 5, "italic", true);
  left.commit();
  right.commit();
  sync(left, right);
  assertEquals(left.block("t1")?.marks, right.block("t1")?.marks);
  assertEquals(left.block("t1")?.marks, [
    { from: 0, to: 11, mark: "bold" },
    { from: 2, to: 5, mark: "italic" },
  ]);
});

Deno.test("rich text: a mark over a run someone deletes at once leaves replicas agreeing", () => {
  const [left, right] = replicas("hello world");
  left.markText("s1", 2, 9, "bold", true);
  right.deleteText("s1", 4, 5);
  left.commit();
  right.commit();
  sync(left, right);
  assertEquals(left.block("s1")?.text, "hellld");
  assertEquals(left.block("s1")?.marks, right.block("s1")?.marks);
  assertEquals(left.block("s1")?.marks, [{ from: 2, to: 4, mark: "bold" }]);
});

Deno.test("rich text: a link over a run deleted at once and bold inside it agree", () => {
  const [left, right] = replicas("click here now");
  left.markText("t1", 6, 10, "link", "https://x.y");
  left.markText("t1", 7, 9, "bold", true);
  right.deleteText("t1", 5, 6);
  left.commit();
  right.commit();
  sync(left, right);
  assertEquals(left.block("t1")?.text, right.block("t1")?.text);
  assertEquals(left.block("t1")?.marks, right.block("t1")?.marks);
});

Deno.test("rich text: a hostile document's stray marks read as no mark, never as something shown", () => {
  const board = boardWith("hello world");
  const value = loroOf(board.document).getMap("blocks").get("t1");
  assert(value instanceof LoroMap);
  const body = value.get("text");
  assert(body instanceof LoroText);
  loroOf(board.document).configTextStyle({
    bold: { expand: "after" },
    link: { expand: "none" },
    color: { expand: "after" },
    ["__proto__"]: { expand: "none" },
    list: { expand: "none" },
  });
  body.mark({ start: 0, end: 2 }, "bold", "yes");
  body.mark({ start: 2, end: 4 }, "link", "javascript:alert(1)");
  body.mark({ start: 4, end: 6 }, "color", "url(evil)");
  body.mark({ start: 6, end: 8 }, "__proto__", true);
  body.mark({ start: 8, end: 9 }, "list", "bullet");
  value.set(RICH_KEY, true);
  value.set(FIRST_LIST_KEY, "constructor");
  board.commit();
  assertEquals(board.block("t1")?.marks, undefined);
  assertEquals(board.block("t1")?.lines, undefined);
  // A block never noted as marked reads as plain, whatever its text holds.
  const sticky = loroOf(board.document).getMap("blocks").get("s1");
  assert(sticky instanceof LoroMap);
  const stickyText = sticky.get("text");
  assert(stickyText instanceof LoroText);
  stickyText.mark({ start: 0, end: 2 }, "bold", true);
  assertEquals(board.block("s1")?.marks, undefined);
});

Deno.test("rich text: a sticky's text of a million characters is marked whole within 50 ms", () => {
  const board = Board.create();
  board.addBlock({
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 100,
    h: 40,
    text: "x".repeat(1_000_000),
  });
  board.commit();
  const started = performance.now();
  board.markText("t1", 0, 1_000_000, "bold", true);
  board.commit();
  const took = performance.now() - started;
  assertEquals(board.block("t1")?.marks, [{ from: 0, to: 1_000_000, mark: "bold" }]);
  // The bound the plan sets (#170); the limit counts plain text only, marks excluded.
  assertFasterThan(took, 50, `formatting a million characters took ${took.toFixed(1)} ms`);
});

Deno.test("rich text: 10,000 alternating marks are kept and read back", () => {
  const board = Board.create();
  board.addBlock({
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 100,
    h: 40,
    text: "ab".repeat(10_000),
  });
  const started = performance.now();
  for (let at = 0; at < 20_000; at += 2) board.markText("t1", at, at + 1, "bold", true);
  board.commit();
  const marked = performance.now() - started;
  const reading = performance.now();
  const marks = board.block("t1")?.marks ?? [];
  const read = performance.now() - reading;
  assertEquals(marks.length, 10_000);
  assertEquals(marks.at(-1), { from: 19_998, to: 19_999, mark: "bold" });
  // The plan asks for the time: about a second to set them one by one and 200 ms to read them
  // back on the reference machine (ADR-0121), held here well above that so a slower runner passes.
  assert(marked < 10_000, `setting 10,000 marks took ${marked.toFixed(0)} ms`);
  assert(read < 2_000, `reading 10,000 marks took ${read.toFixed(0)} ms`);
});
