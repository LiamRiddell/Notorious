/**
 * @module
 * Tests for the text block in the model (#171, ADR-0079): its definition, its style (a type size
 * from 1 to 1,000, its width mode), scaling a type size by a corner, and its exports in every
 * format (a JSON Canvas text node that says it is a text block and reads back as one, a Markdown
 * paragraph in a "Text" file in board order, a CSV row), with hostile ids, sizes and text.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  checkStyle,
  importJsonCanvas,
  MAX_TEXT_FONT_SIZE,
  MIN_TEXT_FONT_SIZE,
  readStyle,
  resolveStyle,
  scaledFontSize,
  TEXT,
  TEXT_FONT_SIZE,
  TEXT_SECTION,
} from "../module.ts";

/**
 * A board holding text blocks at `places`, each with its text.
 */
function boardOf(places: readonly { id: string; x: number; y: number; text: string }[]): Board {
  const board = Board.create();
  for (const place of places) {
    board.addBlock({ ...place, kind: "textBlock", w: 180, h: 42 });
  }
  board.commit();
  return board;
}

/**
 * A board's blocks as an export reads them.
 */
function exported(board: Board) {
  return {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
}

Deno.test("text block: a card with no title whose type is 24 by default and grows with its text", () => {
  assertEquals(TEXT.kind, "textBlock");
  assertEquals(TEXT.noun, {
    bare: "text block",
    indefinite: "a text block",
    plural: "text blocks",
  });
  assertEquals(TEXT.resize, "width-or-scale");
  // Its text takes every mark and lists (ADR-0121).
  assertEquals(TEXT.fields, {
    title: "none",
    body: true,
    collapsible: false,
    target: false,
    richText: {
      marks: ["bold", "italic", "underline", "strike", "link", "color", "highlight"],
      lists: true,
    },
  });
  assertEquals(TEXT.solve, false);
  const defaults = resolveStyle(TEXT, {});
  assertEquals(defaults.fontSize, TEXT_FONT_SIZE);
  assertEquals(defaults.textAlign, "left");
  assertEquals(defaults.widthMode, "auto");
  assertEquals(defaults.textColor, "auto");
  assertEquals([MIN_TEXT_FONT_SIZE, MAX_TEXT_FONT_SIZE], [1, 1000]);
});

Deno.test("text block: its style takes a type size from 1 to 1,000 and two width modes", () => {
  assertEquals(checkStyle(TEXT, { fontSize: 1 }), null);
  assertEquals(checkStyle(TEXT, { fontSize: 1000 }), null);
  assertEquals(checkStyle(TEXT, { fontSize: 36.5 }), null);
  assertEquals(checkStyle(TEXT, { widthMode: "fixed" }), null);
  assertEquals(checkStyle(TEXT, { fontSize: 0 })?.field, "fontSize");
  assertEquals(checkStyle(TEXT, { fontSize: 1001 })?.field, "fontSize");
  // Its background (#1794): a board color, a custom one or none; absent, it reads as none.
  assertEquals(checkStyle(TEXT, { fill: "pink" }), null);
  assertEquals(checkStyle(TEXT, { fill: "none" }), null);
  assertEquals(checkStyle(TEXT, { fill: "#ff00aa" }), null);
  assertEquals(checkStyle(TEXT, { fill: "auto" })?.field, "fill", "no automatic background");
  assertEquals(checkStyle(TEXT, { fill: "__proto__" })?.field, "fill");
  assertEquals(
    resolveStyle(TEXT, readStyle(TEXT, {})).fill,
    "none",
    "stored before it existed: none",
  );
  // A width mode it does not know reads as the default and is never rewritten.
  assertEquals(readStyle(TEXT, { widthMode: "stretch" }), {});
  assertEquals(readStyle(TEXT, { widthMode: "fixed", fontSize: Number.NaN }), {
    widthMode: "fixed",
  });
});

Deno.test("text block: a corner scales the type by a factor, rounded to a tenth and held", () => {
  assertEquals(scaledFontSize(24, 2), 48);
  assertEquals(scaledFontSize(24, 1.5), 36);
  assertEquals(scaledFontSize(24, 1 / 3), 8);
  assertEquals(scaledFontSize(10, 1.234), 12.3);
  assertEquals(scaledFontSize(24, 100), 1000, "held at the largest");
  assertEquals(scaledFontSize(24, 0.001), 1, "held at the smallest");
  for (const value of NUMERIC_EDGES) {
    const usable = Number.isFinite(value) && value > 0;
    const size = scaledFontSize(24, value);
    assertEquals(size === undefined, !usable, String(value));
    if (size !== undefined) assert(size >= 1 && size <= 1000, String(value));
    assertEquals(scaledFontSize(value, 2) === undefined, !usable, `size ${value}`);
  }
});

Deno.test("text block: the board adds, styles and reads a text block", () => {
  const board = Board.create();
  board.addBlock({
    id: "t1",
    kind: "textBlock",
    x: 100,
    y: 100,
    w: 300,
    h: 42,
    text: "Heading",
    style: { widthMode: "fixed", fontSize: 48 },
  });
  board.commit();
  const block = board.block("t1");
  assertEquals(block?.kind, "textBlock");
  assertEquals(block?.text, "Heading");
  assertEquals(block?.style, { fontSize: 48, widthMode: "fixed" });
  board.setStyle("t1", { widthMode: null });
  board.commit();
  assertEquals(board.block("t1")?.style, { fontSize: 48 });
});

Deno.test("text block: hostile ids, sizes and text are refused by name", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    for (const id of PROTOTYPE_WORDS) {
      // An id that fits the pattern is an ordinary id, never a property.
      const fits = /^[A-Za-z0-9_-]{1,64}$/.test(id);
      const add = () => board.addBlock({ id, kind: "textBlock", x: 0, y: 0, w: 180, h: 42 });
      if (fits) add();
      else assertThrows(add, BoardError);
    }
    for (const w of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
      assertThrows(
        () => board.addBlock({ id: "nan", kind: "textBlock", x: 0, y: 0, w, h: 42 }),
        BoardError,
      );
    }
  });
  // A million characters are taken, and one more is refused.
  const board = Board.create();
  board.addBlock({
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 180,
    h: 42,
    text: "a".repeat(1_000_000),
  });
  assertEquals(board.textLength("t1"), 1_000_000);
  assertThrows(() => board.insertText("t1", 0, "b"), BoardError);
});

Deno.test("text block: JSON Canvas writes a text node that says its kind, and reads it back", () => {
  const board = boardOf([{ id: "t1", x: 10, y: 20, text: "Big idea\nsecond line" }]);
  const canvas = JSON.parse(boardToJsonCanvas(exported(board)));
  const [node] = canvas.nodes;
  assertEquals(node.type, "text");
  assertEquals(node.text, "Big idea\nsecond line");
  assertEquals(node.notorious, { kind: "textBlock", style: {} });
  assertEquals([node.x, node.y, node.width, node.height], [10, 20, 180, 42]);
  const imported = importJsonCanvas(JSON.stringify(canvas));
  assert(imported.ok);
  assertEquals(imported.blocks[0]?.kind, "textBlock");
  assertEquals(imported.blocks[0]?.text, "Big idea\nsecond line");
  // A plain text node from another tool is a note, never a text block.
  const plain = importJsonCanvas(
    JSON.stringify({
      nodes: [{ id: "a", type: "text", text: "x", x: 0, y: 0, width: 9, height: 9 }],
    }),
  );
  assert(plain.ok);
  assertEquals(plain.blocks[0]?.kind, "note");
});

Deno.test("text block: Markdown writes each one as a paragraph of a Text file, in board order", () => {
  const board = boardOf([
    { id: "b", x: 0, y: 500, text: "Last" },
    { id: "a", x: 0, y: 0, text: "First\nsame paragraph" },
    { id: "c", x: 900, y: 0, text: "<script>alert(1)</script>" },
  ]);
  const files = boardToMarkdown(exported(board));
  assertEquals(files.map((file) => file.name), [`${TEXT_SECTION}.md`]);
  assertEquals(
    files[0]?.text,
    "# Text\n\nFirst  \nsame paragraph\n\n<script>alert(1)</script>\n\nLast\n",
  );
});

Deno.test("text block: CSV writes a row holding its text", () => {
  const csv = TEXT.formats.csv;
  assert("row" in csv);
  const board = boardOf([{ id: "t1", x: 0, y: 0, text: 'a, "quoted"\nline' }]);
  const block = board.block("t1");
  assert(block !== undefined);
  assertEquals(csv.row(block), ['a, "quoted"\nline', "0"]);
});

Deno.test("text block: its background goes to JSON Canvas and comes back (#1794)", () => {
  const board = Board.create();
  board.addBlock({
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 180,
    h: 42,
    text: "Shaded",
    style: { fill: "yellow" },
  });
  board.commit();
  const canvas = JSON.parse(boardToJsonCanvas(exported(board)));
  assertEquals(canvas.nodes[0].notorious.style.fill, "yellow");
  const imported = importJsonCanvas(JSON.stringify(canvas));
  assert(imported.ok);
  assertEquals(imported.blocks[0]?.style?.fill, "yellow");
});
