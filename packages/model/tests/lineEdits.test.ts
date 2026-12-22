/**
 * @module
 * List lines moved by text edits without the CRDT (#170, ADR-0121): what a page shows and a
 * story's board holds once text is typed, deleted or listed, checked against the board itself at
 * every position, line breaks and the first line included.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "../module.ts";
import {
  type LineFormat,
  lineFormat,
  linesAfterDelete,
  linesAfterInsert,
  linesAfterList,
  listItems,
  listMarker,
  type ListStyle,
  numberedItems,
  sameLines,
} from "../blocks.ts";

const TEXT = "ab\ncd\nef\ngh";

/**
 * The lists a random step sets, or none.
 */
const LISTS: readonly (ListStyle | null)[] = [null, "bullet", "ordered"];

const LINES: readonly LineFormat[] = [
  { line: 0, list: "bullet" },
  { line: 2, list: "ordered", indent: 1 },
  { line: 3, list: "bullet", indent: 2 },
];

/**
 * A text block holding `text` with `lines`, on a board of its own.
 */
function boardOf(text: string, lines: readonly LineFormat[]): Board {
  const board = Board.create();
  board.addBlock({
    id: "t",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 100,
    h: 40,
    text,
    lines: [...lines],
  });
  return board;
}

/**
 * The lines the board holds for the text block.
 */
function held(board: Board): readonly LineFormat[] {
  return board.block("t")?.lines ?? [];
}

Deno.test("line edits: an insertion moves lines as the board does, everywhere in the text", () => {
  for (let at = 0; at <= TEXT.length; at++) {
    for (const inserted of ["x", "\n", "x\ny", "\n\n"]) {
      const board = boardOf(TEXT, LINES);
      board.insertText("t", at, inserted);
      assertEquals(linesAfterInsert(LINES, TEXT, at, inserted), held(board), `${at} ${inserted}`);
    }
    // An insertion naming the lines its breaks start gives exactly those.
    const named: LineFormat[] = [{ line: 1, list: "ordered", indent: 3 }];
    const exact = boardOf(TEXT, LINES);
    exact.insertText("t", at, "x\ny", { lines: named });
    assertEquals(linesAfterInsert(LINES, TEXT, at, "x\ny", named), held(exact), `named at ${at}`);
  }
});

Deno.test("line edits: a deletion takes the lines whose breaks it took, as the board does", () => {
  for (let at = 0; at < TEXT.length; at++) {
    for (let length = 1; at + length <= TEXT.length; length++) {
      const board = boardOf(TEXT, LINES);
      board.deleteText("t", at, length);
      assertEquals(linesAfterDelete(LINES, TEXT, at, length), held(board), `${at} +${length}`);
    }
  }
});

Deno.test("line edits: a list set over a run sets every line it touches, as the board does", () => {
  const cases: [number, number, "bullet" | "ordered" | null, number | undefined][] = [
    [0, 0, "ordered", undefined],
    [1, 4, null, undefined],
    [3, 3, "bullet", 4],
    [0, TEXT.length, "ordered", 0],
    [6, 9, "bullet", undefined],
  ];
  for (const [from, to, list, indent] of cases) {
    const board = boardOf(TEXT, LINES);
    board.setList("t", from, to, list, indent);
    assertEquals(
      linesAfterList(LINES, TEXT, from, to, list, indent),
      held(board),
      `${from}-${to} ${list}`,
    );
  }
});

Deno.test("line edits: random typing, deleting and listing keep the page and board alike", () => {
  // A seeded generator, so a failure repeats.
  let seed = 7;
  const random = (bound: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % bound;
  };
  const board = boardOf(TEXT, LINES);
  let text = TEXT;
  let lines: LineFormat[] = [...LINES];
  for (let step = 0; step < 300; step++) {
    const at = random(text.length + 1);
    const choice = random(3);
    if (choice === 0) {
      const inserted = ["\n", "q", "q\nr", "\n\n"][random(4)] ?? "\n";
      board.insertText("t", at, inserted);
      lines = linesAfterInsert(lines, text, at, inserted);
      text = text.slice(0, at) + inserted + text.slice(at);
    } else if (choice === 1 && at < text.length) {
      const length = 1 + random(Math.min(3, text.length - at));
      board.deleteText("t", at, length);
      lines = linesAfterDelete(lines, text, at, length);
      text = text.slice(0, at) + text.slice(at + length);
    } else {
      const to = Math.min(text.length, at + random(5));
      const list = LISTS[random(3)] ?? null;
      const indent = random(2) === 0 ? undefined : random(5);
      board.setList("t", at, to, list, indent);
      lines = linesAfterList(lines, text, at, to, list, indent);
    }
    assert(sameLines(lines, held(board)), `step ${step}`);
  }
});

Deno.test("line edits: sameLines reads a 0 indent as none, and order as nothing", () => {
  assert(sameLines([{ line: 1, list: "bullet", indent: 0 }], [{ line: 1, list: "bullet" }]));
  assert(sameLines([lineFormat(2, "ordered", 1), lineFormat(1, "bullet", 0)], [
    { line: 1, list: "bullet" },
    { line: 2, list: "ordered", indent: 1 },
  ]));
  assert(!sameLines([{ line: 1, list: "bullet" }], [{ line: 1, list: "ordered" }]));
  assert(!sameLines([], [{ line: 0, list: "bullet" }]));
});

Deno.test("line edits: hostile: odd names and edges change nothing they should not", () => {
  // An insertion naming lines outside its breaks, or line 0, names none of them.
  const named: LineFormat[] = [{ line: 0, list: "bullet" }, { line: 5, list: "ordered" }];
  assertEquals(
    linesAfterInsert(LINES, TEXT, 1, "x\ny", named),
    linesAfterInsert(LINES, TEXT, 1, "x\ny"),
  );
  assertEquals(linesAfterDelete(LINES, TEXT, 4, 0), [...LINES]);
  assertEquals(linesAfterInsert(LINES, TEXT, 4, "plain"), [...LINES]);
  // Text shaped like prototype names is only text.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(linesAfterInsert(LINES, TEXT, 0, word), [...LINES]);
  }
  // A thousand list lines are moved at once.
  const many = Array.from({ length: 1_000 }, (_, line) => lineFormat(line, "bullet", line % 5));
  const text = Array.from({ length: 1_000 }, (_, line) => `item ${line}`).join("\n");
  const started = performance.now();
  const moved = linesAfterInsert(many, text, 0, "top\n");
  assertFasterThan(performance.now() - started, 50, "the time limit");
  assertEquals(moved.length, 1_000);
  assertEquals(moved[1], { line: 2, list: "bullet", indent: 1 });
});

Deno.test("list items: numbered items count up at their level, and start again after a break", () => {
  const items = numberedItems([
    { list: "ordered", indent: 0 },
    { list: "ordered", indent: 1 },
    { list: "ordered", indent: 1 },
    { list: "ordered", indent: 0 },
    null,
    { list: "ordered", indent: 0 },
    { list: "bullet", indent: 2 },
  ]);
  assertEquals(items.map((item) => item?.number ?? null), [1, 1, 2, 2, null, 1, 0]);
  assertEquals(items.map((item) => item === null ? "" : listMarker(item)), [
    "1.",
    "1.",
    "2.",
    "2.",
    "",
    "1.",
    "\u25AA",
  ]);
  // A block's line formats read the same, every line counted.
  assertEquals(listItems(LINES, 4).map((item) => item?.list ?? null), [
    "bullet",
    null,
    "ordered",
    "bullet",
  ]);
  assertEquals(listItems([], -1), []);
});
