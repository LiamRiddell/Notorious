/**
 * @module
 *
 * Tests of the board schema and its migrations: a new board is at the current schema, a board
 * written by an older build is brought up to it as one ordinary change, two replicas migrating at
 * once agree, a board from a newer build is refused by name, the first migration (1 to 2,
 * block styles, ADR-0056) writes only the schema's number, so a board from before styles opens,
 * reads every block as it was and round trips, the second (2 to 3, the stacking order, ADR-0070)
 * gives every block and connector a key in the order the build before drew them, and the fourth
 * (4 to 5, the stored lock, ADR-0071) writes only the number, so every block reads unlocked.
 */
import "#sticky-kind";
import { assertEquals, assertThrows } from "@std/assert";
import { LoroMap, LoroText } from "loro-crdt";
import {
  Board,
  BOARD_MIGRATIONS,
  BOARD_SCHEMA,
  CrdtDocument,
  migrateBoard,
  type Migration,
  readSchema,
  SchemaError,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A migration to the schema after this build's, which it does not have, used to test the
 * mechanism: it writes each note's height as a whole number of 24 px rows.
 */
const TO_NEXT: Migration = {
  from: BOARD_SCHEMA,
  describe: "round note heights to 24 px rows",
  apply: (root) => {
    // A box's size is `boxes`' `<id>.s`, `[w, h]` (ADR-0414 section 1).
    const boxes = root.map("boxes");
    for (const [key, size] of boxes.entries()) {
      if (!key.endsWith(".s") || !Array.isArray(size)) continue;
      const [w, h]: unknown[] = size;
      if (typeof h === "number") boxes.set(key, [w, Math.max(24, Math.round(h / 24) * 24)]);
    }
  },
};

/**
 * Every migration this build knows, and the test's step past it.
 */
const TO_NEXT_FROM_ANY: readonly Migration[] = [...BOARD_MIGRATIONS, TO_NEXT];

/**
 * The schema after this build's.
 */
const NEXT = BOARD_SCHEMA + 1;

/**
 * A board at the current schema holding one note `height` high.
 */
function boardAt(height: number): Board {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: height });
  board.commit();
  return board;
}

/**
 * A board as a build from before styles wrote it, at schema 1: a note, a sticky and a frame, the
 * note inside the frame, written field by field as that build did, with no `style` map.
 */
function schemaOneBoard(): CrdtDocument {
  return boardWritten(1, [["f1", "frame", null], ["n1", "note", "f1"], ["s1", "sticky", null]]);
}

/**
 * A board at `schema` as an older build wrote it, field by field, with no `style` map and no
 * stacking keys: one block for each of `fields`, as id, kind and parent.
 */
function boardWritten(
  schema: number,
  fields: readonly (readonly [string, string, string | null])[],
): CrdtDocument {
  // The meta map first, then each block's fields in the order that build wrote them.
  const document = CrdtDocument.create();
  const loro = loroOf(document);
  const meta = loro.getMap("meta");
  meta.set("kind", "board");
  meta.set("schema", schema);
  const blocks = loro.getMap("blocks");
  for (const [id, kind, parent] of fields) {
    const block = blocks.setContainer(id, new LoroMap());
    block.set("kind", kind);
    for (const [name, value] of [["x", 10], ["y", 20], ["w", 300], ["h", 200]] as const) {
      block.set(name, value);
    }
    block.set("title", `${kind} title`);
    block.set("collapsed", false);
    if (parent !== null) block.set("parent", parent);
    block.setContainer("text", new LoroText()).insert(0, `${kind} text`);
  }
  document.commit("board.created");
  return document;
}

Deno.test("schema: a new board is at the current schema and needs no migration", () => {
  // A new board is written at the current schema, and every migration is listed in order.
  const board = Board.create();
  assertEquals(BOARD_SCHEMA, 7);
  assertEquals(readSchema(board.document), BOARD_SCHEMA);
  assertEquals(migrateBoard(board.document), []);
  // Vault format 3 started the schema at 1 (ADR-0404 §1); schema 2 marks mind map roots (ADR-0423)
  // and schema 3 fills boxes from each block's map (ADR-0454)
  // and schema 4 gives a drawing an opacity (ADR-0458), schema 5 the checklist formats (ADR-0453)
  // and schema 6 repairs boxes saved wrong, from the board's history (ADR-0454),
  // and schema 7 has pictures and row files name registry assets (ADR-0486).
  assertEquals(BOARD_MIGRATIONS.map((step) => step.from), [1, 2, 3, 4, 5, 6]);
});

Deno.test("schema: a migration runs once, as an ordinary change, and is recorded", () => {
  const board = boardAt(250);
  const before = board.document.changeCount();
  assertEquals(migrateBoard(board.document, TO_NEXT_FROM_ANY, NEXT), [BOARD_SCHEMA]);
  assertEquals(readSchema(board.document, NEXT), NEXT);
  assertEquals(board.block("n1")?.h, 240);
  assertEquals(board.document.changeCount(), before + 1);
  assertEquals(migrateBoard(board.document, TO_NEXT_FROM_ANY, NEXT), [], "already migrated");
});

Deno.test("schema: two replicas migrating at once merge to one result", () => {
  const board = boardAt(250);
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  migrateBoard(board.document, TO_NEXT_FROM_ANY, NEXT);
  migrateBoard(document, TO_NEXT_FROM_ANY, NEXT);
  board.document.import(document.exportSince(null));
  document.import(board.document.exportSince(null));
  assertEquals(board.document.exportCanonicalSnapshot(), document.exportCanonicalSnapshot());
  assertEquals(readSchema(document, NEXT), NEXT);
});

Deno.test("schema: a board from a newer build is refused by name, and nothing is written", () => {
  const board = boardAt(100);
  migrateBoard(board.document, TO_NEXT_FROM_ANY, NEXT);
  const count = board.document.changeCount();
  assertThrows(() => readSchema(board.document, BOARD_SCHEMA), SchemaError, "newer Notorious");
  assertThrows(() => Board.open(board.document), SchemaError, "newer Notorious");
  assertThrows(() => migrateBoard(board.document), SchemaError, "newer");
  assertEquals(board.document.changeCount(), count);
});

Deno.test("schema: a missing step is refused rather than skipped", () => {
  const board = boardAt(100);
  assertThrows(
    () => migrateBoard(board.document, [], NEXT),
    SchemaError,
    `no migration from board schema ${BOARD_SCHEMA}`,
  );
  assertEquals(readSchema(board.document), BOARD_SCHEMA);
  assertThrows(() => migrateBoard(schemaOneBoard(), [], 2), SchemaError, "from board schema 1");
});

Deno.test("schema: two replicas migrating a schema 1 board at once agree", () => {
  const first = schemaOneBoard();
  const second = CrdtDocument.create();
  second.import(first.exportSince(null));
  migrateBoard(first);
  migrateBoard(second);
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  assertEquals(first.exportCanonicalSnapshot(), second.exportCanonicalSnapshot());
  assertEquals(readSchema(second), BOARD_SCHEMA);
});
