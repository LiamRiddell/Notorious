/**
 * @module
 * Spreadsheet cells and lines pasted as a grid of stickies (#194): the layout of cells (empty
 * cells keeping their slot, ragged rows, a single cell, empty input), of lines (a square grid of
 * at most ten columns), the Markdown table the Text choice makes, the limits refused by name, a
 * cell too long for a sticky pasted as a note in its slot, and the edits planned, quickly, for
 * 5,000 cells. Hostile cell text pastes as text.
 */
import "#sticky-kind";
import { assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  cellSlots,
  clipboardOperations,
  type ClipboardPasteInput,
  type ClipboardPlace,
  CommandError,
  lineSlots,
  markdownTable,
  TOO_MANY_CELLS,
  TOO_MUCH_TEXT,
} from "@notorious/commands";

/**
 * A place with one frame under (0, 0) and ids counted up.
 */
function place(stickyText?: number): ClipboardPlace {
  let next = 0;
  return {
    frameAt: (x, y) => x === 0 && y === 0 ? "f1" : null,
    newId: () => `b${++next}`,
    ...(stickyText === undefined ? {} : { stickyText }),
  };
}

/**
 * The added blocks of a plan, as kind, x, y and text.
 */
function added(input: ClipboardPasteInput, at = place()): string[] {
  return clipboardOperations(input, at).operations.flatMap((operation) =>
    operation.action === "add"
      ? [
        `${operation.block.kind} ${operation.block.x},${operation.block.y} ${operation.block.text}`,
      ]
      : []
  );
}

Deno.test("pasted cells: one slot per non-empty cell, in its row and column", () => {
  assertEquals(cellSlots([["a", "b"], ["c", "d"], ["e", "f"]]), {
    rows: 3,
    columns: 2,
    slots: [
      { row: 0, column: 0, text: "a" },
      { row: 0, column: 1, text: "b" },
      { row: 1, column: 0, text: "c" },
      { row: 1, column: 1, text: "d" },
      { row: 2, column: 0, text: "e" },
      { row: 2, column: 1, text: "f" },
    ],
  });
  // Empty cells keep their slot; ragged rows leave their last slots empty; cells are trimmed.
  assertEquals(cellSlots([[" a ", "", "c"], ["d"]]).slots, [
    { row: 0, column: 0, text: "a" },
    { row: 0, column: 2, text: "c" },
    { row: 1, column: 0, text: "d" },
  ]);
  // Empty rows and columns at the edges go; one in the middle stays.
  assertEquals(cellSlots([["", ""], ["", "x"], ["", ""], ["", "y"], ["", " "]]), {
    rows: 3,
    columns: 1,
    slots: [{ row: 0, column: 0, text: "x" }, { row: 2, column: 0, text: "y" }],
  });
  assertEquals(cellSlots([["only"]]), {
    rows: 1,
    columns: 1,
    slots: [{ row: 0, column: 0, text: "only" }],
  });
  for (const table of [[], [[]], [["", " \t"]]]) {
    assertEquals(cellSlots(table), { rows: 0, columns: 0, slots: [] });
  }
});

Deno.test("pasted cells: a 3 by 2 block is six stickies 20 apart, centered on the point", () => {
  // Stickies are 200 by 200, S square: the grid is 420 by 640, so its corner is (-210, -320).
  assertEquals(added({ table: [["a", "b"], ["c", "d"], ["e", "f"]], at: { x: 0, y: 0 } }), [
    "sticky -210,-320 a",
    "sticky 10,-320 b",
    "sticky -210,-100 c",
    "sticky 10,-100 d",
    "sticky -210,120 e",
    "sticky 10,120 f",
  ]);
  const plan = clipboardOperations({ table: [["a", "b"]], at: { x: 0, y: 0 } }, place());
  assertEquals(plan.created, ["b1", "b2"]);
  // Every sticky goes into the frame under the grid's middle.
  for (const operation of plan.operations) {
    assertEquals(operation.action === "add" ? operation.block.parent : null, "f1");
  }
});

Deno.test("pasted cells: a cell too long for a sticky is a note in its slot", () => {
  assertEquals(added({ table: [["short", "much too long"]], at: { x: 0, y: 0 } }, place(5)), [
    "sticky -210,-100 short",
    "note -50,-90 much too long",
  ]);
});

Deno.test("pasted cells: Text makes one note holding a Markdown table", () => {
  assertEquals(
    markdownTable([["Item", "Cost"], ["Flights", "£300"], ["a|b", "two\nlines"], ["ragged"]]),
    "| Item | Cost |\n| --- | --- |\n| Flights | £300 |\n| a\\|b | two lines |\n| ragged |  |",
  );
  assertEquals(markdownTable([]), "");
  assertEquals(added({ table: [["a", "b"], ["c", "d"]], as: "text", at: { x: 500, y: 500 } }), [
    "note 340,410 | a | b |\n| --- | --- |\n| c | d |",
  ]);
});

Deno.test("pasted lines: one sticky per non-empty line, in a square grid of at most ten columns", () => {
  assertEquals(lineSlots("a\nb\nc\nd"), {
    rows: 2,
    columns: 2,
    slots: [
      { row: 0, column: 0, text: "a" },
      { row: 0, column: 1, text: "b" },
      { row: 1, column: 0, text: "c" },
      { row: 1, column: 1, text: "d" },
    ],
  });
  assertEquals([lineSlots("1\n2\n3\n4\n5").columns, lineSlots("1\n2\n3\n4\n5").rows], [3, 2]);
  const many = Array.from({ length: 150 }, (_, index) => `idea ${index}`).join("\r\n");
  assertEquals([lineSlots(many).columns, lineSlots(many).rows], [10, 15]);
  // Empty and space-only lines are skipped, not left as gaps.
  assertEquals(lineSlots("a\n\n   \n\tb\n").slots.map((slot) => slot.text), ["a", "b"]);
  assertEquals(lineSlots(" \n "), { rows: 0, columns: 0, slots: [] });
  assertEquals(added({ text: "a\nb\nc\nd", as: "lines", at: { x: 0, y: 0 } }).length, 4);
});

Deno.test("pasted cells: past the limits nothing is pasted, refused by name", () => {
  const refused = (make: () => unknown, message: string) => {
    const error = assertThrows(make, CommandError);
    assertEquals([error.reason, error.message], ["too_large", message]);
  };
  const row = (count: number) => Array.from({ length: count }, (_, index) => `c${index}`);
  // 5,001 cells (51 rows of 100 is too many rows anyway; 50 by 100 is 5,000, the most).
  assertEquals(cellSlots(Array.from({ length: 50 }, () => row(100))).slots.length, 5_000);
  refused(() => cellSlots(Array.from({ length: 51 }, () => row(10))), TOO_MANY_CELLS);
  refused(() => cellSlots(Array.from({ length: 50 }, () => row(101))), TOO_MANY_CELLS);
  refused(() => lineSlots(row(5_001).join("\n")), TOO_MANY_CELLS);
  assertEquals(lineSlots(row(5_000).join("\n")).slots.length, 5_000);
  refused(() => cellSlots([["x".repeat(600_000), "y".repeat(600_000)]]), TOO_MUCH_TEXT);
  // Refused through the plan too, with nothing planned.
  refused(
    () =>
      clipboardOperations(
        { text: row(5_001).join("\n"), as: "lines", at: { x: 0, y: 0 } },
        place(),
      ),
    TOO_MANY_CELLS,
  );
});

Deno.test("pasted cells: as only where it fits, one content only", () => {
  const at = { x: 0, y: 0 };
  for (
    const input of [
      { table: [["a"]], as: "lines" as const, at },
      { html: "<b>a</b>", as: "lines" as const, at },
      { text: "a", as: "stickies" as const, at },
      { url: "https://example.com", as: "text" as const, at },
      { table: [["a"]], text: "a", at },
    ]
  ) {
    const error = assertThrows(() => clipboardOperations(input, place()), CommandError);
    assertEquals(error.reason, "invalid");
  }
});

Deno.test("pasted cells: hostile cell text is pasted as text", async () => {
  await expectPrototypeUntouched(() => {
    const table = [[...PROTOTYPE_WORDS], [
      '=HYPERLINK("http://x")',
      "<img onerror=x()>",
      "a\u0000b",
    ]];
    const texts = added({ table, at: { x: 0, y: 0 } }).map((line) =>
      line.split(" ").slice(2).join(" ")
    );
    assertEquals(texts, [...PROTOTYPE_WORDS, '=HYPERLINK("http://x")', "<img onerror=x()>", "ab"]);
  });
  assertThrows(() => cellSlots([["\uD800"]]), CommandError);
});

Deno.test("pasted cells: 5,000 stickies plan as one change quickly", () => {
  const table = Array.from(
    { length: 50 },
    (_, row) => Array.from({ length: 100 }, (_, column) => `${row}:${column}`),
  );
  const started = performance.now();
  const plan = clipboardOperations({ table, at: { x: 0, y: 0 } }, place());
  const took = performance.now() - started;
  assertEquals([plan.operations.length, plan.created.length], [5_000, 5_000]);
  assertFasterThan(took, 50, `planning 5,000 stickies took ${took} ms`);
});
