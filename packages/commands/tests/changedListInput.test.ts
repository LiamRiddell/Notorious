/**
 * @module
 * The input of `vault.board.changed.list` (#4348): the board, the point to list from and the page,
 * with what is left out filled in; a page past its bounds, an end with no start, a look-alike
 * board or point, an oversized point and script-shaped or prototype-named input refused by name.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_CHANGED_PAGE, MAX_CHANGED_ROWS, MAX_POINT_HEADS } from "@notorious/protocol";
import {
  CHANGED_LIST_ANSWER,
  CHANGED_LIST_INPUT,
  changedListInput,
  DEFAULT_CHANGED_PAGE,
  InputError,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const POINT = { heads: ["7@1", "12@204"], at: 1_766_600_000_000 };
const LATER = { heads: ["9@1", "12@204"], at: 1_766_600_100_000 };

/**
 * The sentence an input is refused with.
 */
function refusal(input: unknown): string {
  return assertThrows(() => changedListInput(input), InputError).message;
}

Deno.test("changed list input: what is left out is a first look, from the newest, at the usual size", () => {
  assertEquals(changedListInput({ board: BOARD }), {
    board: BOARD,
    point: null,
    page: { until: null, from: 0, count: DEFAULT_CHANGED_PAGE },
  });
});

Deno.test("changed list input: a later page keeps every field it names", () => {
  assertEquals(
    changedListInput({ board: BOARD, point: POINT, until: LATER, from: 50, count: 10 }),
    { board: BOARD, point: POINT, page: { until: LATER, from: 50, count: 10 } },
  );
});

Deno.test("changed list input: a page is 1 to the most a page holds, from a whole row", () => {
  for (const count of [1, MAX_CHANGED_PAGE]) {
    assertEquals(changedListInput({ board: BOARD, count }).page.count, count);
  }
  for (const count of [0, MAX_CHANGED_PAGE + 1, 1.5, "5", Number.NaN]) {
    assert(refusal({ board: BOARD, count }).includes("count"), String(count));
  }
  assertEquals(
    changedListInput({ board: BOARD, from: MAX_CHANGED_ROWS }).page.from,
    MAX_CHANGED_ROWS,
  );
  for (const from of [-1, 0.5, MAX_CHANGED_ROWS + 1, Number.POSITIVE_INFINITY]) {
    assert(refusal({ board: BOARD, from }).includes("from"), String(from));
  }
});

Deno.test("changed list input: an end with no start is refused by name", () => {
  const message = refusal({ board: BOARD, until: LATER });
  assert(message.includes("until"), message);
  assert(message.includes("`point`"), message);
});

Deno.test("changed list input: hostile: look-alikes, scripts and oversized points are refused by name", () => {
  const heads = (value: unknown) => ({ board: BOARD, point: { heads: value, at: 0 } });
  const many = Array.from({ length: MAX_POINT_HEADS + 1 }, (_, writer) => `1@${writer + 1}`);
  const hostile: readonly (readonly [string, unknown])[] = [
    ["board", { board: "<script>alert(1)</script>" }],
    ["board", { board: BOARD.toLowerCase() }],
    // A Cyrillic letter that looks like the B it stands for.
    ["board", { board: BOARD.replace("B", "\u0412") }],
    ["board", { board: `${BOARD}0` }],
    ["heads", heads([])],
    ["heads", heads(many)],
    ["heads", heads(["\uFF17@1"])],
    ["heads", heads(["007@1"])],
    ["heads", heads(["7@1", "8@1"])],
    ["heads", heads(["<script>"])],
    ["point", { board: BOARD, point: "7@1" }],
    ["point", { board: BOARD, point: null }],
    ["at", { board: BOARD, point: { heads: ["7@1"], at: -1 } }],
    ["until", { board: BOARD, point: POINT, until: { heads: ["7@1"] } }],
    ["person", { board: BOARD, person: "Sam" }],
  ];
  for (const [field, input] of hostile) {
    const message = refusal(input);
    assert(message.includes(field), `${field}: ${message}`);
  }
});

Deno.test("changed list input: hostile: prototype names are refused and change nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      refusal({ board: word });
      refusal(JSON.parse(`{"board": "${BOARD}", "${word}": {"polluted": true}}`));
      refusal(
        JSON.parse(`{"board": "${BOARD}", "point": {"heads": ["7@1"], "at": 0, "${word}": 1}}`),
      );
    }
  });
});

Deno.test("changed list: a tool is told each field and what it answers", () => {
  const input = JSON.stringify(CHANGED_LIST_INPUT.json);
  for (const field of ["board", "point", "until", "from", "count"]) {
    assert(input.includes(`"${field}"`), field);
  }
  assert(input.includes("present point"), "the point says what leaving it out answers");
  const page = { rows: [], total: 0, writers: [], point: POINT, unplaced: 0 };
  assertEquals(CHANGED_LIST_ANSWER.read({ value: page }, "answer"), { value: page });
  assertThrows(() => CHANGED_LIST_ANSWER.read({ value: null }, "answer"), InputError);
});
