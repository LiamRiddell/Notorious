import { assert, assertEquals, assertNotEquals, assertThrows } from "@std/assert";
import { is, read } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  BOARD_POINT,
  CHANGED_KINDS,
  CHANGED_PAGE,
  CHANGED_ROW,
  changedRowId,
  MAX_CHANGED_PAGE,
  MAX_POINT_HEADS,
} from "../src/boardPoint.ts";

/**
 * A point comes back from a caller that kept it, so it is read as a stranger's (ADR-0712): one
 * change has one spelling, and nothing the CRDT would quietly put up with gets through.
 */

const ROW = {
  id: "block:s1:agent:Research",
  writer: { kind: "agent", name: "Research" },
  of: "block",
  item: "s1",
  kinds: ["moved"],
  at: 1_000,
  note: null,
};

const PAGE = {
  rows: [ROW],
  total: 1,
  writers: [{ writer: ROW.writer, rows: 1 }],
  point: { heads: ["12@345"], at: 5 },
  unplaced: 0,
};

Deno.test("BOARD_POINT: reads a point of one head and one of the most heads", () => {
  assert(is(BOARD_POINT, { heads: ["0@0"], at: 0 }));
  assert(is(BOARD_POINT, { heads: ["9999999999@18446744073709551615"], at: 1 }));
  const heads = Array.from({ length: MAX_POINT_HEADS }, (_, index) => `7@${index}`);
  assertEquals(read(BOARD_POINT, { heads, at: 1 }), { heads, at: 1 });
});

Deno.test("BOARD_POINT: refuses a head that only looks like one", () => {
  const hostile = [
    ...PROTOTYPE_WORDS,
    ...PROTOTYPE_WORDS.map((word) => `1@${word}`),
    // A second spelling of a number Loro would read as the same change.
    "007@1",
    "7@01",
    "00@1",
    "-1@1",
    "1.5@1",
    "1@",
    "@1",
    "1",
    "1@2@3",
    " 1@2",
    "1@2\n",
    "\u0661@1",
    "12345678901@1",
    "1@123456789012345678901",
    "<script>alert(1)</script>",
    "javascript:alert(1)",
    "'; DROP TABLE boards; --",
  ];
  for (const head of hostile) {
    assertThrows(() => read(BOARD_POINT, { heads: [head], at: 0 }), Error, "heads", head);
  }
});

Deno.test("BOARD_POINT: refuses one writer twice, whether the same change or another", () => {
  assertThrows(() => read(BOARD_POINT, { heads: ["1@2", "1@2"], at: 0 }), Error, "writer twice");
  assertThrows(() => read(BOARD_POINT, { heads: ["1@2", "9@2"], at: 0 }), Error, "writer twice");
  // Two writers at the same counter are two heads.
  assert(is(BOARD_POINT, { heads: ["1@2", "1@22"], at: 0 }));
});

Deno.test("BOARD_POINT: refuses no heads, too many, a time that isn't one and other fields", () => {
  const tooMany = Array.from({ length: MAX_POINT_HEADS + 1 }, (_, index) => `1@${index}`);
  for (
    const point of [
      { heads: [], at: 0 },
      { heads: tooMany, at: 0 },
      { heads: "1@2", at: 0 },
      { heads: ["1@2"] },
      { heads: ["1@2"], at: -1 },
      { heads: ["1@2"], at: 0.5 },
      { heads: ["1@2"], at: Number.NaN },
      { heads: ["1@2"], at: Number.POSITIVE_INFINITY },
      { heads: ["1@2"], at: "0" },
      { heads: ["1@2"], at: 0, time: 1 },
      null,
      [],
      "1@2",
    ]
  ) {
    assert(!is(BOARD_POINT, point), JSON.stringify(point));
  }
});

Deno.test("BOARD_POINT: a field named for a prototype is refused and reaches none", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const point: unknown = JSON.parse(`{"heads":["1@2"],"at":0,"${word}":{"polluted":true}}`);
      assert(!is(BOARD_POINT, point), word);
    }
  });
});

Deno.test("CHANGED_ROW: reads each kind of row, and one nobody signed", () => {
  for (const kind of CHANGED_KINDS) assert(is(CHANGED_ROW, { ...ROW, kinds: [kind] }));
  assert(is(CHANGED_ROW, { ...ROW, of: "connector", writer: null, note: "Tidied up" }));
});

Deno.test("CHANGED_ROW: refuses a row that says nothing, or says it wrongly", () => {
  for (
    const change of [
      { kinds: [] },
      { kinds: ["moved", "moved"] },
      { kinds: ["renamed"] },
      { of: "layer" },
      { item: "a b" },
      { item: "" },
      { writer: { kind: "robot", name: "R" } },
      { writer: { kind: "agent", name: "x".repeat(81) } },
      { note: "x".repeat(501) },
      { at: -1 },
    ]
  ) {
    assert(!is(CHANGED_ROW, { ...ROW, ...change }), JSON.stringify(change));
  }
});

Deno.test("CHANGED_PAGE: holds at most one page of rows and always a point", () => {
  assert(is(CHANGED_PAGE, PAGE));
  const rows = Array.from({ length: MAX_CHANGED_PAGE + 1 }, () => ROW);
  assert(is(CHANGED_PAGE, { ...PAGE, rows: rows.slice(1) }));
  assert(!is(CHANGED_PAGE, { ...PAGE, rows }));
  assert(!is(CHANGED_PAGE, { ...PAGE, point: null }));
  assert(!is(CHANGED_PAGE, { ...PAGE, total: -1 }));
});

Deno.test("changedRowId: two rows never share an id, whatever a writer is called", () => {
  assertEquals(changedRowId("block", "s1", { kind: "agent", name: "Research" }), ROW.id);
  assertEquals(changedRowId("connector", "s1", null), "connector:s1:");
  assertNotEquals(
    changedRowId("block", "s1", { kind: "agent", name: "a:person:b" }),
    changedRowId("block", "s1", { kind: "person", name: "b" }),
  );
  // Nobody is not a writer with an empty name.
  assertNotEquals(
    changedRowId("block", "s1", null),
    changedRowId("block", "s1", { kind: "person", name: "" }),
  );
});
