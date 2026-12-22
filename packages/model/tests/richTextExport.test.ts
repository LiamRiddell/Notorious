/**
 * @module
 * Rich text without the CRDT (#170, ADR-0121): the rules a fragment, a copy and the board share
 * (runs, marks, lines, a format cut into pieces), and every export writing marks and lists: Markdown
 * as `**`, `*`, `<u>`, `~~`, `==` and links, JSON Canvas with the same Markdown and the exact text
 * beside it for an import to read back, and CSV as plain text. A fragment and a copy carry them.
 */
import { STICKY, STICKY_TEXT } from "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  boardToJsonCanvas,
  boardToMarkdown,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { copyOperations, plainFragmentSource } from "../fragment.ts";
import { exportBoard } from "../module.ts";
import { addOperations } from "../src/copies.ts";
import {
  type Block,
  cardMarkdown,
  checkLines,
  checkMarks,
  isInlineMark,
  isListStyle,
  lineAt,
  lineStarts,
  markdownText,
  rangeProblem,
  sliceFormat,
  storedMarkValue,
  TEXT,
  TEXT_RICH,
  withKeptColors,
} from "../blocks.ts";

/**
 * A block of `kind` holding `text` and a format, the rest at defaults.
 */
function block(kind: Block["kind"], text: string, format: Partial<Block> = {}): Block {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text,
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
    ...format,
  };
}

Deno.test("text marks: lines start at 0 and after every line break", () => {
  assertEquals(lineStarts(""), [0]);
  assertEquals(lineStarts("a"), [0]);
  assertEquals(lineStarts("a\n"), [0, 2]);
  assertEquals(lineStarts("\n\nb"), [0, 1, 2]);
  const starts = lineStarts("ab\ncd\nef");
  assertEquals([0, 2, 3, 5, 6, 8].map((at) => lineAt(starts, at)), [0, 0, 1, 1, 2, 2]);
});

Deno.test("text marks: a run fits only inside the text, forwards, between whole characters", () => {
  assertEquals(rangeProblem("hello", 0, 5), null);
  assertEquals(rangeProblem("hello", 2, 2, true), null);
  for (const [from, to] of [[2, 2], [3, 1], [-1, 2], [0, 6], [0.5, 1]]) {
    assert(rangeProblem("hello", from, to) !== null, `${from} to ${to}`);
  }
  assert(rangeProblem("a\u{1F600}b", 0, 2) !== null, "half of an emoji");
  assertEquals(rangeProblem("a\u{1F600}b", 1, 3), null);
  assertEquals(rangeProblem("hello", "0", 2), "from and to must be numbers");
});

Deno.test("text marks: names are looked up in the lists, so prototype words are none", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(isInlineMark(word), false, word);
    assertEquals(isListStyle(word), false, word);
  }
  assertEquals(isInlineMark("bold"), true);
  assertEquals(isListStyle("ordered"), true);
});

Deno.test("text marks: a mark's value is stored one way", () => {
  assertEquals(storedMarkValue("bold", true), { ok: true, value: true });
  assertEquals(storedMarkValue("bold", "true").ok, false);
  assertEquals(storedMarkValue("link", "notorious.app"), {
    ok: true,
    value: "https://notorious.app",
  });
  assertEquals(storedMarkValue("link", "javascript:alert(1)"), {
    ok: false,
    message: "Only web and mail links are allowed",
  });
  assertEquals(storedMarkValue("link", `https://x.y/${"a".repeat(10_000)}`).ok, false);
  assertEquals(storedMarkValue("color", "#ABC"), { ok: true, value: "#aabbcc" });
  assertEquals(storedMarkValue("highlight", "light_yellow"), { ok: true, value: "light_yellow" });
  for (const color of ["constructor", "#fff;background:url(x)", "#12345", "LIGHT_YELLOW"]) {
    assertEquals(storedMarkValue("color", color).ok, false, color);
  }
});

Deno.test("text marks: a list of marks is checked, sorted and stored one way", () => {
  const checked = checkMarks(
    [
      { from: 3, to: 5, mark: "link", value: "example.com" },
      { from: 0, to: 2, mark: "bold", value: "ignored" },
    ],
    "hello",
    STICKY_TEXT,
  );
  assertEquals(checked, {
    ok: true,
    value: [
      { from: 0, to: 2, mark: "bold" },
      { from: 3, to: 5, mark: "link", value: "https://example.com" },
    ],
  });
  assertEquals(checkMarks([{ from: 0, to: 9, mark: "bold" }], "hello", STICKY_TEXT).ok, false);
  assertEquals(
    checkMarks([{ from: 0, to: 1, mark: "color", value: "red" }], "hi", STICKY_TEXT).ok,
    false,
  );
  assertEquals(checkMarks([{ from: 0, to: 1, mark: "bold" }], "hi", undefined).ok, false);
  assertEquals(checkMarks([], "", undefined), { ok: true, value: [] });
});

Deno.test("text marks: line formats name lines the text has, once each, line 0 only where allowed", () => {
  assertEquals(checkLines([{ line: 1, list: "bullet", indent: 0 }], "a\nb", TEXT_RICH, false), {
    ok: true,
    value: [{ line: 1, list: "bullet" }],
  });
  assertEquals(checkLines([{ line: 0, list: "bullet" }], "a", TEXT_RICH, false).ok, false);
  assertEquals(checkLines([{ line: 0, list: "bullet" }], "a", TEXT_RICH, true).ok, true);
  assertEquals(checkLines([{ line: 2, list: "bullet" }], "a\nb", TEXT_RICH, true).ok, false);
  const twice = [{ line: 1, list: "bullet" }, { line: 1, list: "ordered" }] as const;
  assertEquals(checkLines(twice, "a\nb", TEXT_RICH, true).ok, false);
  assertEquals(
    checkLines([{ line: 0, list: "bullet", indent: 5 }], "a", TEXT_RICH, true).ok,
    false,
  );
  assertEquals(checkLines([{ line: 0, list: "bullet" }], "a", STICKY_TEXT, true).ok, false);
});

Deno.test("text marks: a format cut into pieces carries the marks and lines inside each", () => {
  const text = "abc\ndef\nghi";
  const format = {
    marks: [{ from: 1, to: 6, mark: "bold" }, { from: 9, to: 10, mark: "italic" }],
    lines: [{ line: 0, list: "bullet" }, { line: 1, list: "ordered" }, { line: 2, list: "bullet" }],
  } as const;
  assertEquals(sliceFormat(text, format, 0, 5, true), {
    marks: [{ from: 1, to: 5, mark: "bold" }],
    lines: [{ line: 0, list: "bullet" }, { line: 1, list: "ordered" }],
  });
  // The second piece goes into the second line and starts the third.
  assertEquals(sliceFormat(text, format, 5, 11, false), {
    marks: [{ from: 0, to: 1, mark: "bold" }, { from: 4, to: 5, mark: "italic" }],
    lines: [{ line: 1, list: "bullet" }],
  });
  assertEquals(sliceFormat(text, {}, 0, 11, true), {});
});

Deno.test("export: Markdown writes bold, italic and a link as Markdown does", () => {
  const sticky = block("sticky", "a b c", {
    marks: [
      { from: 0, to: 1, mark: "bold" },
      { from: 2, to: 3, mark: "italic" },
      { from: 4, to: 5, mark: "link", value: "https://x.y" },
    ],
  });
  assertEquals(cardMarkdown(sticky, []), "**a** *b* [c](https://x.y)\n");
});

Deno.test("export: marks nest, spaces stay outside emphasis, color is left out", () => {
  const text = "one two three";
  assertEquals(
    markdownText(text, {
      marks: [
        { from: 0, to: 13, mark: "link", value: "https://x.y/a(b)" },
        { from: 3, to: 13, mark: "bold" },
        { from: 4, to: 7, mark: "italic" },
        { from: 0, to: 3, mark: "color", value: "red" },
      ],
    }),
    "[one ***two* three**](https://x.y/a%28b%29)",
  );
  assertEquals(
    markdownText("a b", {
      marks: [
        { from: 0, to: 1, mark: "underline" },
        { from: 2, to: 3, mark: "strike" },
        { from: 0, to: 3, mark: "highlight", value: "yellow" },
      ],
    }),
    "<mark><u>a</u> ~~b~~</mark>",
  );
  // A mark over a line break closes at the end of one line and opens on the next.
  assertEquals(
    markdownText("ab\ncd", { marks: [{ from: 1, to: 4, mark: "bold" }] }),
    "a**b**\n**c**d",
  );
});

Deno.test("export: Keep colors writes a text color as a span and a highlight's color on its mark", () => {
  const marks = [
    { from: 0, to: 3, mark: "color" as const, value: "red" },
    { from: 4, to: 7, mark: "highlight" as const, value: "#ffee00" },
  ];
  // Off, as every export reads, color is left out and a highlight is a bare mark.
  assertEquals(markdownText("one two", { marks }), "one <mark>two</mark>");
  const kept = withKeptColors(() => markdownText("one two", { marks }));
  assert(kept.startsWith('<span style="color: #'), kept);
  assert(kept.includes('</span> <mark style="background-color: #ffee00">two</mark>'), kept);
  // The option is off again after the export, and a color that is no color writes nothing.
  assertEquals(markdownText("one two", { marks }), "one <mark>two</mark>");
  assertEquals(
    withKeptColors(() =>
      markdownText("a", { marks: [{ from: 0, to: 1, mark: "color", value: "auto" }] })
    ),
    "a",
  );
  // It is off again even when the writing throws, and a hostile value is no color at all.
  try {
    withKeptColors(() => {
      throw new RangeError("stop");
    });
  } catch (error) {
    assert(error instanceof RangeError);
  }
  assertEquals(markdownText("one two", { marks }), "one <mark>two</mark>");
  assertEquals(
    withKeptColors(() =>
      markdownText("a", { marks: [{ from: 0, to: 1, mark: "color", value: '"><script>' }] })
    ),
    "a",
  );
});

Deno.test("export: lists write a dash or their number, three spaces a level", () => {
  const text = "first\nsecond\ninner\nthird\nplain\nagain";
  assertEquals(
    markdownText(text, {
      lines: [
        { line: 0, list: "ordered" },
        { line: 1, list: "ordered" },
        { line: 2, list: "bullet", indent: 1 },
        { line: 3, list: "ordered" },
        { line: 5, list: "ordered" },
      ],
    }),
    "1. first\n2. second\n   - inner\n3. third\nplain\n1. again",
  );
});

Deno.test("export: a text with no marks or lines is written exactly as before", () => {
  for (const text of ["", "plain", "**not bold** and - not a list", "a\n\nb  "]) {
    assertEquals(markdownText(text, {}), text);
    assertEquals(cardMarkdown(block("sticky", text), []), cardMarkdown(block("note", text), []));
  }
});

Deno.test("export: JSON Canvas carries the Markdown and the exact text, read back as it was", () => {
  const board = Board.create();
  const marks = [{ from: 0, to: 4, mark: "bold" }, {
    from: 5,
    to: 9,
    mark: "link",
    value: "https://x.y",
  }] as const;
  board.addBlock({
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    text: "bold link",
    marks: [...marks],
  });
  board.addBlock({
    id: "t",
    kind: "textBlock",
    x: 300,
    y: 0,
    w: 180,
    h: 42,
    text: "a\nb",
    lines: [{ line: 0, list: "bullet" }, { line: 1, list: "bullet", indent: 1 }],
  });
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const byId = (id: string) => file.nodes.find((node: { id: string }) => node.id === id);
  assertEquals(byId("s").text, "**bold** [link](https://x.y)");
  assertEquals(byId("t").text, "- a\n   - b");
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const read = new Map(imported.blocks.map((each) => [each.kind, each]));
  assertEquals([read.get("sticky")?.text, read.get("sticky")?.marks], ["bold link", [...marks]]);
  assertEquals(read.get("textBlock")?.lines, [{ line: 0, list: "bullet" }, {
    line: 1,
    list: "bullet",
    indent: 1,
  }]);
  // Each kind reads its own node back the same way.
  const sticky = board.block("s");
  assert(sticky !== undefined);
  const node = STICKY.formats.jsonCanvas.write(sticky, []);
  const place = { id: "s", x: 0, y: 0, w: 200, h: 200 };
  assertEquals(STICKY.formats.jsonCanvas.read(node, place)?.marks, [...marks]);
  assert(TEXT.formats.jsonCanvas.read !== undefined);
});

Deno.test("export: a JSON Canvas node edited outside Notorious keeps the edit as text", () => {
  const sticky = block("sticky", "bold", { marks: [{ from: 0, to: 4, mark: "bold" }] });
  const node = STICKY.formats.jsonCanvas.write(sticky, []);
  assert(node.type === "text");
  const edited = { ...node, text: "**bold** and more" };
  const place = { id: "b1", x: 0, y: 0, w: 200, h: 200 };
  const read = STICKY.formats.jsonCanvas.read(edited, place);
  assertEquals([read?.text, read?.marks], ["**bold** and more", undefined]);
  // A hostile copy beside the Markdown is passed over, never read as marks.
  const hostile = {
    ...node,
    notorious: {
      kind: "sticky" as const,
      style: {},
      text: "bold",
      marks: [{ from: 0, to: 99, mark: "bold" as const }],
    },
  };
  assertEquals(STICKY.formats.jsonCanvas.read(hostile, place)?.marks, undefined);
});

Deno.test("export: Markdown files write marks and lists; CSV writes plain text", () => {
  const text = block("textBlock", "x\ny", {
    marks: [{ from: 0, to: 1, mark: "bold" }],
    lines: [{ line: 1, list: "ordered" }],
  });
  const files = boardToMarkdown({
    name: "Board",
    blocks: [text],
    connectors: [],
    results: new Map(),
  });
  const written = files.find((each) => each.name === "Text.md");
  assert(written !== undefined && written.text.includes("**x**  \n1. y"), written?.text);
  const csv = TEXT.formats.csv;
  assert("row" in csv);
  assertEquals(csv.row(text)[0], "x\ny");
});

Deno.test("fragment: a copy carries marks and lines; a fragment without them still reads", async () => {
  const board = Board.create();
  board.addBlock({
    id: "t",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 180,
    h: 42,
    text: "a\nb",
    marks: [{ from: 0, to: 1, mark: "link", value: "https://x.y" }],
    lines: [{ line: 1, list: "ordered" }],
  });
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["t"], null);
  assert(made.ok);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  const copied = copyOperations(read.fragment, {
    dx: 5,
    dy: 5,
    newId: (letter) => `${letter}1`,
    frameFor: () => null,
  });
  assert(copied.ok);
  const target = Board.create();
  for (const operation of copied.operations) {
    if (operation.action === "add") target.addBlock(operation.block);
  }
  const copy = target.block("b1");
  assertEquals([copy?.marks, copy?.lines], [board.block("t")?.marks, board.block("t")?.lines]);
  const { marks: _marks, lines: _lines, ...plain } = made.fragment.blocks[0] ?? {};
  assert(readFragment({ ...made.fragment, blocks: [plain] }).ok);
  // A mark past the end of its text, or one the kind does not take, is refused whole.
  for (const marks of [[{ from: 0, to: 9, mark: "bold" }], [{ from: 0, to: 1, mark: "nope" }]]) {
    const bad = readFragment(
      JSON.parse(JSON.stringify({ ...made.fragment, blocks: [{ ...plain, marks }] })),
    );
    assert(!bad.ok);
  }
  await expectPrototypeUntouched(() => {
    readFragment(JSON.parse(
      `{"format":"notorious.fragment","version":13,"origin":{"board":null,"bounds":{"x":0,"y":0,"w":1,"h":1}},` +
        `"blocks":[{"id":"t","kind":"textBlock","x":0,"y":0,"w":1,"h":1,"title":"","text":"a","parent":null,` +
        `"collapsed":false,"style":{},"marks":[{"from":0,"to":1,"mark":"__proto__"}]}],"connectors":[]}`,
    ));
  });
});

Deno.test("copies: text longer than one edit splits its marks and lines among the parts", () => {
  // Text just past one edit's limit, with a bold run across the cut and a list on each line.
  const text = `${"a".repeat(99_999)}\n${"b".repeat(50_000)}`;
  const operations = addOperations({
    id: "t",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 100,
    h: 40,
    text,
    marks: [{ from: 99_990, to: 100_010, mark: "bold" }],
    lines: [{ line: 0, list: "bullet" }, { line: 1, list: "ordered" }],
  });
  assertEquals(operations.length, 2);
  const [add, insert] = operations;
  assert(add?.action === "add" && insert?.action === "insert");
  assertEquals(add.block.marks, [{ from: 99_990, to: 100_000, mark: "bold" }]);
  assertEquals(add.block.lines, [{ line: 0, list: "bullet" }, { line: 1, list: "ordered" }]);
  assertEquals(insert.marks, [{ from: 0, to: 10, mark: "bold" }]);
  assertEquals(insert.lines, undefined);
  const board = Board.create();
  board.addBlock(add.block);
  board.insertText("t", insert.at, insert.text, {
    ...(insert.marks === undefined ? {} : { marks: insert.marks }),
  });
  assertEquals(board.block("t")?.marks, [{ from: 99_990, to: 100_010, mark: "bold" }]);
  assertEquals(board.block("t")?.lines?.length, 2);
});

Deno.test("export: a board's Markdown keeps colors only when asked, through exportBoard's option", () => {
  // A text block with a red word, exported with and without the option.
  const block: Block = {
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 100,
    h: 30,
    title: "",
    text: "red words",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
    marks: [{ from: 0, to: 3, mark: "color", value: "#aa0000" }],
  };
  const board = { name: "B", blocks: [block], connectors: [], results: new Map() };
  const text = (kept: boolean) =>
    exportBoard(board, "markdown", undefined, { keepColors: kept }).map((file) => String(file.text))
      .join("\n");
  assert(!text(false).includes("<span"), "off by default");
  assert(text(true).includes('<span style="color: #aa0000">red</span> words'), text(true));
  assert(!text(false).includes("<span"), "off again after a kept export");
});
