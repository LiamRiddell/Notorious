/**
 * History and restore across documents by causality (ADR-0404 §5, #1673). The review's clocks
 * case: one command's two halves stamped two years apart are one history item and restore
 * together; a restore never reads a time. A dataset another board shows is left as it is unless
 * chosen, with the boards named. A rolled-back half, a change in no group and hostile messages
 * are never items.
 */
import { assertEquals } from "@std/assert";
import type { CrdtChange } from "@notorious/model";
import { PROTOTYPE_WORDS } from "#test-kit";
import { causalRestore, groupedHistory, writeCommitMessage } from "../module.ts";

const BOARD = "01JD00000000000000000000A1";
const DATASET = "01JD0000000000000000000001";
const NOTES = "01JD0000000000000000000002";
const AUTHOR = { kind: "person", name: "Sam" } as const;
const YEAR = 365 * 24 * 60 * 60 * 1_000;
const NOBODY_ELSE = { shownElsewhere: new Map<string, string[]>(), chosen: new Set<string>() };

/**
 * A group id made of one repeated hex digit.
 */
function group(digit: string): string {
  return digit.repeat(32);
}

/**
 * An index change ending at `frontier`, made at `time`, linked to `deps` under `id` when given.
 */
function indexChange(
  frontier: string,
  time: number,
  id: string | null = null,
  deps: { document: string; version: string[] }[] = [],
): CrdtChange {
  const link = id === null ? null : { group: id, deps };
  return { frontier, time, message: writeCommitMessage(AUTHOR, null, null, 1, link) };
}

/**
 * A content change ending at `frontier`, made at `time`, a half of group `id` when given.
 */
function contentChange(frontier: string, time: number, id: string | null = null): CrdtChange {
  const note = "content.edit:dataset:person";
  const message = id === null ? note : JSON.stringify({ note, group: id, deps: [] });
  return { frontier, time, message };
}

/**
 * A board whose second change is the index half of group a, made against the dataset at 1@9,
 * whose content half was stamped two years after it; a third change is group b's index half.
 */
function clocks() {
  const dataset = {
    document: DATASET,
    changes: [
      contentChange("0@9", 0),
      contentChange("1@9", 2 * YEAR, group("a")),
      contentChange("2@9", YEAR),
      contentChange("3@9", YEAR, group("b")),
    ],
  };
  const index = {
    document: BOARD,
    changes: [
      indexChange("0@5", 0),
      indexChange("1@5", 0, group("a"), [{ document: DATASET, version: ["1@9"] }]),
      indexChange("2@5", YEAR, group("b"), [{ document: DATASET, version: ["3@9"] }]),
    ],
  };
  return { index, dataset };
}

Deno.test("document history: one command's two halves stamped years apart are one item", () => {
  const { index, dataset } = clocks();
  const items = groupedHistory(index, [dataset]);
  assertEquals(items.map((item) => item.group), [null, group("a"), group("b")]);
  assertEquals(items[1]?.parts, [{ document: DATASET, frontier: "1@9" }]);
  assertEquals(items[2]?.parts, [{ document: DATASET, frontier: "3@9" }]);
  // Typing in no group is the dataset's own history, never an item of the board's.
  assertEquals(items.flatMap((item) => item.parts).length, 2);
});

Deno.test("document history: a restore follows deps, so both halves come back together", () => {
  const { index, dataset } = clocks();
  // Restored to group a: the dataset goes to what a's index half was made against, 1@9, not to
  // what a time would pick (its half reads two years later than the index half).
  assertEquals(causalRestore(index, "1@5", [dataset], NOBODY_ELSE), {
    point: "1@5",
    documents: [{ document: DATASET, version: ["1@9"] }],
    left: [],
  });
  // Restored to before both: the dataset goes to just before group a's half.
  assertEquals(causalRestore(index, "0@5", [dataset], NOBODY_ELSE)?.documents, [
    { document: DATASET, version: ["0@9"] },
  ]);
  assertEquals(causalRestore(index, "2@5", [dataset], NOBODY_ELSE)?.documents, [
    { document: DATASET, version: ["3@9"] },
  ]);
});

Deno.test("document history: a restore of board A leaves the dataset board B shows unless chosen", () => {
  const { index, dataset } = clocks();
  const shownElsewhere = new Map([[DATASET, ["01JD00000000000000000000B1"]]]);
  const left = causalRestore(index, "0@5", [dataset], { shownElsewhere, chosen: new Set() });
  assertEquals(left?.documents, []);
  assertEquals(left?.left, [{ document: DATASET, boards: ["01JD00000000000000000000B1"] }]);
  const chosen = causalRestore(index, "0@5", [dataset], {
    shownElsewhere,
    chosen: new Set([DATASET]),
  });
  assertEquals(chosen?.documents, [{ document: DATASET, version: ["0@9"] }]);
  assertEquals(chosen?.left, []);
});

Deno.test("document history: a rolled-back half, an unnamed document and a missing point are no part", () => {
  const { index, dataset } = clocks();
  // A half whose index half never landed: its group is named by no index change.
  const notes = { document: NOTES, changes: [contentChange("0@3", 0, group("c"))] };
  const items = groupedHistory(index, [dataset, notes]);
  assertEquals(items.some((item) => item.parts.some((part) => part.document === NOTES)), false);
  assertEquals(causalRestore(index, "1@5", [notes], NOBODY_ELSE)?.documents, []);
  assertEquals(causalRestore(index, "9@5", [dataset], NOBODY_ELSE), null);
});

Deno.test("document history: hostile messages read as no group", () => {
  const hostile = [
    ...PROTOTYPE_WORDS.map((word) => `{"${word}":{"group":"${group("a")}"}}`),
    `{"group":"${group("a")}","deps":"__proto__"}`,
    `{"group":"${group("a").toUpperCase()}","deps":[]}`,
    "x".repeat(10_000),
  ];
  const index = {
    document: BOARD,
    changes: hostile.map((message, at) => ({ frontier: `${at}@5`, time: 0, message })),
  };
  const dataset = { document: DATASET, changes: [contentChange("0@9", 0, group("a"))] };
  assertEquals(groupedHistory(index, [dataset]).every((item) => item.group === null), true);
  assertEquals(causalRestore(index, "0@5", [dataset], NOBODY_ELSE)?.documents, []);
});
