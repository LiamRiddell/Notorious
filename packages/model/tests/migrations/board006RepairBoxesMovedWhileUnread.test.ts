/**
 * @module
 * Tests of board006RepairBoxesMovedWhileUnread: the contract every schema step keeps (a migrated board survives a save,
 * a second run writes nothing, two replicas converge, hostile input is migrated or refused, a
 * newer board is refused, a failing step leaves it alone), then what this step changes.
 */
import { assertEquals } from "@std/assert";
import { LoroDoc, LoroMap } from "loro-crdt";
import { CrdtDocument, loroOf } from "../../src/crdt.ts";
import {
  documentFromRoots,
  type GoldenRoots,
  rootsOfDocument,
} from "../../src/migrations/goldenDocument.ts";
import { BOARD_SCHEMA, migrateBoard, readSchema } from "../../src/schema.ts";
import { recordOf } from "../migrationKit.ts";
import step from "../../src/migrations/steps/board006RepairBoxesMovedWhileUnread.ts";
import {
  assertConverges,
  assertFailureLeavesBoard,
  assertIdempotent,
  assertMigrates,
  assertRefusesNewer,
  assertSurvivesHostile,
  fixtureAt,
} from "../migrationKit.ts";

/**
 * The board frozen at schema 5 (v005.json), the one this step starts from.
 */
const roots = (await fixtureAt(5)).roots;

Deno.test("board006RepairBoxesMovedWhileUnread: migrates a board and the result survives a save", () => {
  assertMigrates(step, roots);
});

Deno.test("board006RepairBoxesMovedWhileUnread: a second run writes nothing", () => {
  assertIdempotent(step, roots);
});

Deno.test("board006RepairBoxesMovedWhileUnread: two replicas migrating at once converge to one board", () => {
  assertConverges(step, roots);
});

Deno.test("board006RepairBoxesMovedWhileUnread: hostile input is migrated or refused, never a crash", () => {
  assertSurvivesHostile(step, roots);
});

Deno.test("board006RepairBoxesMovedWhileUnread: a board of the next schema is refused by name", () => {
  assertRefusesNewer(step, roots);
});

Deno.test("board006RepairBoxesMovedWhileUnread: a step that fails half way leaves the board as it was", () => {
  assertFailureLeavesBoard(roots, step.from);
});

/**
 * The blocks of a board made by a build before boxes: five stickies, a shape and a text block,
 * each box on its own map, and the boxes an early build wrote for them while it did not read them.
 */
const BEFORE: GoldenRoots = {
  meta: { kind: "board", schema: 1 },
  blocks: {
    b1: { kind: "sticky", x: 129, y: -257, w: 200, h: 200, z: "a0", text: { $text: "Ship" } },
    b2: { kind: "sticky", x: 771, y: 303, w: 200, h: 200, z: "a1", text: { $text: "Alpha" } },
    b3: { kind: "shape", x: 870, y: 819, w: 120, h: 120, z: "a2", text: { $text: "cd" } },
    b4: { kind: "textBlock", z: "a3", text: { $text: "Words" } },
  },
  boxes: {
    // A move while the boxes were unread: the origin plus the delta, the same for b2 and b3.
    b1: { $value: [0, -19] },
    b2: { $value: [-84, -11] },
    b3: { $value: [-84, -11] },
    // A resize that was not read either: b2's size is wrong, and the other sizes were never there.
    "b2.s": { $value: [70, 80] },
    b4: { $value: [-92, 99] },
    "b4.s": { $value: [180, 42] },
  },
};

/**
 * `BEFORE` as the first version of the step to schema 3 left it: its own numbers taken off, its
 * boxes kept, saved as `board.migrated:1->5`. `after` edits the result, as a person would later.
 */
function savedByTheFirstStep(after?: (loro: LoroDoc) => void): CrdtDocument {
  const document = documentFromRoots(BEFORE);
  const loro = loroOf(document);
  for (const id of ["b1", "b2", "b3"]) {
    const block = loro.getMap("blocks").get(id);
    if (!(block instanceof LoroMap)) throw new Error("the fixture's block is missing");
    const size = [block.get("w"), block.get("h")];
    for (const key of ["x", "y", "w", "h"]) block.delete(key);
    // The first step filled a size where there was none, and kept one that was there.
    if (loro.getMap("boxes").get(`${id}.s`) === undefined) {
      loro.getMap("boxes").set(`${id}.s`, size);
    }
  }
  loro.getMap("meta").set("schema", 5);
  document.commit("board.migrated:1->5");
  after?.(loro);
  document.commit("edit");
  return document;
}

/**
 * The `boxes` root of `document` as plain values.
 */
function boxesOf(document: CrdtDocument): Record<string, unknown> {
  return recordOf(rootsOfDocument(document)["boxes"]);
}

Deno.test("board006RepairBoxesMovedWhileUnread: a box nobody changed since goes back to the block's own numbers", () => {
  const document = savedByTheFirstStep();
  assertEquals(migrateBoard(document), [5, 6]);
  const boxes = boxesOf(document);
  assertEquals(boxes["b1"], [129, -257]);
  assertEquals(boxes["b2"], [771, 303]);
  assertEquals(boxes["b3"], [870, 819]);
  assertEquals(boxes["b2.s"], [200, 200]);
  assertEquals(boxes["b3.s"], [120, 120]);
  // A block with no numbers of its own keeps the box it has.
  assertEquals(boxes["b4"], [-92, 99]);
  assertEquals(boxes["b4.s"], [180, 42]);
  // Done once: the board is at 6 and another open writes nothing.
  assertEquals(readSchema(document), BOARD_SCHEMA);
  assertEquals(migrateBoard(document), []);
});

Deno.test("board006RepairBoxesMovedWhileUnread: a box someone moved or resized since stays", () => {
  const document = savedByTheFirstStep((loro) => {
    loro.getMap("boxes").set("b2", [10, 20]);
    loro.getMap("boxes").set("b3.s", [300, 150]);
  });
  migrateBoard(document);
  const boxes = boxesOf(document);
  assertEquals(boxes["b2"], [10, 20], "moved since: the person's place stays");
  assertEquals(boxes["b3.s"], [300, 150], "resized since: the person's size stays");
  assertEquals(boxes["b1"], [129, -257], "unmoved: repaired");
  assertEquals(boxes["b3"], [870, 819]);
});

Deno.test("board006RepairBoxesMovedWhileUnread: a board whose history holds no such migration is left as it is", () => {
  const document = documentFromRoots({ ...BEFORE, meta: { kind: "board", schema: 5 } });
  assertEquals(migrateBoard(document), [5, 6]);
  assertEquals(boxesOf(document)["b2"], [-84, -11]);
  // And a board the fixed step migrated has its boxes at the numbers already: nothing to write.
  const fixed = documentFromRoots({ ...BEFORE, meta: { kind: "board", schema: 1 } });
  assertEquals(migrateBoard(fixed), [1, 2, 3, 4, 5, 6]);
  assertEquals(boxesOf(fixed)["b2"], [771, 303]);
  assertEquals(readSchema(fixed), BOARD_SCHEMA);
});

Deno.test("board006RepairBoxesMovedWhileUnread: two replicas repairing at once converge", () => {
  const first = savedByTheFirstStep();
  const second = CrdtDocument.create();
  second.import(first.exportSnapshot());
  migrateBoard(first);
  migrateBoard(second);
  first.import(second.exportSnapshot());
  second.import(first.exportSnapshot());
  assertEquals(rootsOfDocument(first), rootsOfDocument(second));
  assertEquals(boxesOf(first)["b1"], [129, -257]);
});

Deno.test("board006RepairBoxesMovedWhileUnread: hostile: numbers that are no place or size are never copied", () => {
  const hostile: GoldenRoots = {
    ...BEFORE,
    blocks: {
      ...recordOf(BEFORE["blocks"]),
      b1: { kind: "sticky", x: "far", y: 1e12, w: 0, h: Number.NaN, z: "a0" },
    },
  };
  const document = documentFromRoots(hostile);
  const loro = loroOf(document);
  const block = loro.getMap("blocks").get("b1");
  if (block instanceof LoroMap) { for (const key of ["x", "y", "w", "h"]) block.delete(key); }
  loro.getMap("meta").set("schema", 5);
  document.commit("board.migrated:1->5");
  migrateBoard(document);
  assertEquals(boxesOf(document)["b1"], [0, -19]);
});
