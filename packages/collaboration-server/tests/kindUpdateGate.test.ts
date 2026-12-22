/**
 * @module
 * The board worker's gate for a plugin that must update first (#1717, ADR-0408 §2): a block of a
 * plugin this build runs below the vault's floor, or whose data a board holds at a newer version,
 * takes a move, a lock, a key and a frame and nothing else, refused with `update_required` and the
 * update words, whoever sends the edit; a floor no higher than the installed version gates
 * nothing, and a plugin named like an inherited property is no plugin.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { applyOperations } from "../src/applyOperations.ts";
import { OperationError } from "../src/operationBlocks.ts";
import {
  markOutdated,
  readKindFloors,
  shareKindFloors,
  showEveryKind,
  useKindFloors,
} from "../src/kindGate.ts";

const PERSON = { kind: "person" as const, name: "Sam" };
const AGENT = { kind: "agent" as const, name: "Research agent" };

/**
 * A board holding a table and a sticky.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "t1", kind: "table", x: 0, y: 0, w: 400, h: 200, title: "Costs" });
  made.addBlock({ id: "s1", kind: "sticky", x: 500, y: 0, w: 200, h: 200, text: "a" });
  made.addBlock({ id: "f1", kind: "frame", x: -100, y: -100, w: 2_000, h: 2_000 });
  made.commit();
  return made;
}

/**
 * The refusal `operations` meet, or null when they went in.
 */
function refusalOf(
  target: Board,
  operations: readonly BoardOperation[],
  writer: typeof PERSON | typeof AGENT = PERSON,
): OperationError | null {
  try {
    applyOperations(target, operations, "test", writer);
    return null;
  } catch (error) {
    if (error instanceof OperationError) return error;
    throw error;
  }
}

Deno.test("update gate: below the floor a block takes a move, a lock, a key and a frame only", () => {
  const target = board();
  useKindFloors(target, new Map([["tables", 2]]));
  try {
    for (
      const operations of [
        [{ action: "move", id: "t1", x: 1, y: 1 }],
        [{ action: "lock", id: "t1", locked: true }],
        [{ action: "lock", id: "t1", locked: false }],
        [{ action: "z", item: "block", id: "t1", z: "b0" }],
        [{ action: "parent", id: "t1", parent: "f1" }],
      ] satisfies BoardOperation[][]
    ) {
      assertEquals(refusalOf(target, operations), null, JSON.stringify(operations));
    }
    const before = target.document.exportCanonicalSnapshot();
    for (const writer of [PERSON, AGENT]) {
      for (
        const operations of [
          [{ action: "title", id: "t1", title: "Renamed" }],
          [{ action: "remove", id: "t1" }],
          [{ action: "move", id: "t1", x: 2, y: 2 }, { action: "title", id: "t1", title: "x" }],
        ] satisfies BoardOperation[][]
      ) {
        const refused = refusalOf(target, operations, writer);
        assertEquals(refused?.reason, "update_required", JSON.stringify(operations));
        assertStringIncludes(refused?.message ?? "", "update Notorious to work with it");
        assertStringIncludes(refused?.message ?? "", "tables plugin");
      }
    }
    assertEquals(target.document.exportCanonicalSnapshot(), before, "nothing was written");
    // Another plugin's block keeps working.
    assertEquals(refusalOf(target, [{ action: "title", id: "f1", title: "Q3" }]), null);
  } finally {
    showEveryKind();
  }
});

Deno.test("update gate: a floor at or below the installed version gates nothing", () => {
  const target = board();
  useKindFloors(target, new Map([["tables", 1], ["stickies", 0]]));
  try {
    assertEquals(refusalOf(target, [{ action: "title", id: "t1", title: "Renamed" }]), null);
  } finally {
    showEveryKind();
  }
});

Deno.test("update gate: a board holding a plugin's newer data gates its blocks the same way", () => {
  markOutdated(["frames"]);
  try {
    const refused = refusalOf(board(), [{ action: "title", id: "f1", title: "Q3" }]);
    assertEquals(refused?.reason, "update_required");
    assertEquals(refusalOf(board(), [{ action: "title", id: "t1", title: "Fine" }]), null);
  } finally {
    showEveryKind();
  }
});

Deno.test("update gate: hostile plugin names gate nothing", () => {
  const target = board();
  useKindFloors(target, new Map(PROTOTYPE_WORDS.map((word) => [word, 99])));
  markOutdated(PROTOTYPE_WORDS);
  try {
    assert(refusalOf(target, [{ action: "title", id: "t1", title: "Renamed" }]) === null);
  } finally {
    showEveryKind();
  }
});

Deno.test("update gate: a vault's floors gate only the boards of that vault", () => {
  // One worker holds a board of a vault that set a floor and a board of one that set none.
  const floored = board();
  const free = board();
  useKindFloors(floored, new Map([["tables", 2]]));
  const edit = [{ action: "title", id: "t1", title: "Renamed" }] satisfies BoardOperation[];
  assertEquals(refusalOf(floored, edit)?.reason, "update_required");
  assertEquals(refusalOf(free, edit), null);
  // The next floors for a board replace its last.
  useKindFloors(floored, new Map());
  assertEquals(refusalOf(floored, edit), null);
});

Deno.test("update gate: the floors an open message carries are read strictly", () => {
  assertEquals(readKindFloors(new Map([["tables", 2]])), new Map([["tables", 2]]));
  assertEquals(readKindFloors(new Map([["constructor", 3]]))?.get("constructor"), 3);
  for (
    const bad of [
      { tables: 2 },
      [["tables", 2]],
      null,
      new Map([["Tables", 2]]),
      new Map([["tables", -1]]),
      new Map([["tables", 1.5]]),
      new Map([["tables", 1_000_001]]),
      new Map([["tables", "2"]]),
      new Map([[2, 2]]),
      new Map([["a".repeat(41), 2]]),
      // 201 plugins, each a different name of letters only.
      new Map(Array.from({ length: 201 }, (_, at) => [`p${letters(at)}`, 1])),
    ]
  ) {
    assertEquals(readKindFloors(bad), null, String(bad));
  }
});

/**
 * `count` written in letters only: its base-26 digits, each a letter.
 */
function letters(count: number): string {
  return count.toString(26).replace(/[0-9]/g, (digit) => "qrstuvwxyz"[Number(digit)] ?? "");
}

Deno.test("update gate: a working copy of a board is gated by the board's floors", () => {
  const target = board();
  const copy = board();
  useKindFloors(target, new Map([["tables", 2]]));
  shareKindFloors(target, copy);
  const edit = [{ action: "title", id: "t1", title: "Renamed" }] satisfies BoardOperation[];
  assertEquals(refusalOf(copy, edit)?.reason, "update_required");
  // A board with no floors shares none.
  const plain = board();
  const plainCopy = board();
  shareKindFloors(plain, plainCopy);
  assertEquals(refusalOf(plainCopy, edit), null);
});
