/**
 * @module
 * The pointer gate on pictures and row files (ADR-0404 §2, ADR-0486, #1985): a block names a
 * picture or a row's file as `<registry id>.<extension>`, and the server holds every write of such a
 * name to `pointerVerdict` as it holds a content pointer, whatever sent it (an add, a picture
 * edit, a table's edit, a table added whole, an undo). A writer points a block at an asset only
 * when the core vouched for it in the run, a block of the kind already points at it here, or a
 * person's own undo puts it back; an image takes only a picture type; a refusal reads the same
 * whether or not the asset exists; and a legacy blob name an older board kept names no asset.
 */
import "#sticky-kind";
import "./imageStandIn.ts";
import "./tableStandIn.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import { checkOperations, OperationError } from "../module.ts";
import { POINTER_REFUSAL } from "../src/pointerGate.ts";

const PICTURE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1D";
const SECOND = "01JB8Q6Z3V4K5M6N7P8Q9R0S1E";
const FILE = "01JB8Q6Z3V4K5M6N7P8Q9R0S1F";

const PERSON = Object.freeze({ kind: "person", name: "Ana" } as const);
const AGENT = Object.freeze({ kind: "agent", name: "Planner" } as const);

/**
 * The name a block holds for registry asset `id`.
 */
function named(id: string, extension = "png"): string {
  return `${id}.${extension}`;
}

/**
 * A grant for `id` of `type`.
 */
function grant(id: string, type: string): PointerGrant {
  return { asset: id, type };
}

/**
 * The edit that adds an image of `asset` as block `id`.
 */
function addImage(id: string, asset: string): BoardOperation {
  const image = { asset, width: 640, height: 480 };
  return { action: "add", block: { id, kind: "image", x: 0, y: 0, w: 320, h: 240, image } };
}

/**
 * A board holding an image of `PICTURE` and a table with a row.
 */
function sampleBoard(): Board {
  const board = Board.create();
  board.addBlock({
    id: "i1",
    kind: "image",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    image: { asset: named(PICTURE), width: 640, height: 480 },
  });
  board.addBlock({ id: "t1", kind: "table", x: 400, y: 0, w: 400, h: 200 });
  return board;
}

/**
 * What a check says: nothing for an edit that passes, or the code and message it was refused with.
 */
function verdict(
  operations: readonly BoardOperation[],
  writer: typeof PERSON | typeof AGENT,
  grants: readonly PointerGrant[] = [],
  restoring = false,
) {
  try {
    checkOperations(sampleBoard(), operations, { ...writer, grants }, restoring);
    return null;
  } catch (error) {
    if (!(error instanceof OperationError)) throw error;
    return { code: error.reason, message: error.message };
  }
}

const REFUSED = { code: "not_allowed", message: `edit 1: ${POINTER_REFUSAL}` };

Deno.test("picture gate: an image added needs the core's word for its asset, of a picture type", () => {
  const add = [addImage("i2", named(SECOND))];
  assertEquals(verdict(add, PERSON), REFUSED);
  assertEquals(verdict(add, AGENT), REFUSED);
  assertEquals(verdict(add, PERSON, [grant(SECOND, "image/png")]), null);
  assertEquals(verdict(add, AGENT, [grant(SECOND, "image/svg+xml")]), null);
  // A grant of a type an image does not take, for another asset, or none at all vouches for nothing.
  assertEquals(verdict(add, PERSON, [grant(SECOND, "application/pdf")]), REFUSED);
  assertEquals(verdict(add, PERSON, [grant(SECOND, "text/html")]), REFUSED);
  assertEquals(verdict(add, PERSON, [grant(FILE, "image/png")]), REFUSED);
});

Deno.test("picture gate: a picture a block of the kind already shows here is pointed at again with no word", () => {
  // Another image of the one the board shows (a copy, a paste on the same board), or the same
  // picture cropped: the extension is a hint, the id is what points.
  assertEquals(verdict([addImage("i2", named(PICTURE))], AGENT), null);
  assertEquals(verdict([addImage("i2", named(PICTURE, "jpg"))], AGENT), null);
  const crop = {
    asset: named(PICTURE),
    width: 640,
    height: 480,
    crop: { x: 0, y: 0, w: 0.5, h: 1 },
  };
  assertEquals(verdict([{ action: "picture", id: "i1", image: crop }], AGENT), null);
});

Deno.test("picture gate: a picture edit that changes the asset is held to the same word", () => {
  const swap = { asset: named(SECOND), width: 10, height: 10 };
  const edit: BoardOperation = { action: "picture", id: "i1", image: swap };
  assertEquals(verdict([edit], PERSON), REFUSED);
  assertEquals(verdict([edit], AGENT, [grant(SECOND, "image/webp")]), null);
  assertEquals(verdict([edit], PERSON, [grant(SECOND, "audio/mpeg")]), REFUSED);
});

Deno.test("picture gate: a person's own undo puts back what the board held, an agent's does not", () => {
  const add = [addImage("i2", named(SECOND))];
  assertEquals(verdict(add, PERSON, [], true), null);
  assertEquals(verdict(add, AGENT, [], true), REFUSED);
});

Deno.test("picture gate: a legacy blob name names no asset and is not held to the gate", () => {
  const legacy = `${"ab".repeat(32)}.png`;
  assertEquals(verdict([addImage("i2", legacy)], AGENT), null);
  assertEquals(
    verdict(
      [{ action: "picture", id: "i1", image: { asset: legacy, width: 1, height: 1 } }],
      AGENT,
    ),
    null,
  );
});

Deno.test("picture gate: a batch is refused whole at the first edit that points where the writer may not", () => {
  const grants = [grant(SECOND, "image/png")];
  const batch = [addImage("i2", named(SECOND)), addImage("i3", named(FILE))];
  assertEquals(verdict(batch, PERSON, grants), {
    code: "not_allowed",
    message: `edit 2: ${POINTER_REFUSAL}`,
  });
  // The first alone passes: the refusal is the second edit's, not the run's.
  assertEquals(verdict(batch.slice(0, 1), PERSON, grants), null);
});

Deno.test("picture gate: a table's files are held to it on a row, a files edit and a table added whole", () => {
  const files = [{ asset: named(FILE, "pdf"), name: "Plan.pdf", bytes: 10 }];
  const rowEdit: BoardOperation = {
    action: "tableEdit",
    id: "t1",
    edit: { change: "row", row: "r1", order: "a0", files },
  };
  const filesEdit: BoardOperation = {
    action: "tableEdit",
    id: "t1",
    edit: { change: "files", row: "r1", files },
  };
  const table = {
    id: "t2",
    kind: "table" as const,
    x: 0,
    y: 500,
    w: 400,
    h: 200,
    table: {
      columns: [],
      rows: [{ id: "r1", order: "a0", cells: {}, files }],
    },
  };
  const whole: BoardOperation = { action: "add", block: table };
  for (const operation of [rowEdit, filesEdit, whole]) {
    assertEquals(verdict([operation], AGENT), REFUSED);
    // Any type the vault keeps is a file a row may hold.
    assertEquals(verdict([operation], AGENT, [grant(FILE, "application/pdf")]), null);
    assertEquals(verdict([operation], PERSON, [grant(FILE, "video/mp4")]), null);
    assertEquals(verdict([operation], AGENT, [grant(SECOND, "application/pdf")]), REFUSED);
  }
  // A cell, a view and a row's removal name no file.
  const cell: BoardOperation = {
    action: "tableEdit",
    id: "t1",
    edit: { change: "cell", row: "r1", column: "c1", value: "x" },
  };
  assertEquals(verdict([cell], AGENT), null);
});

Deno.test("picture gate: a table that already holds a file may be edited with it again, and one added of a block's kind elsewhere is not vouched", () => {
  const board = sampleBoard();
  const files = [{ asset: named(FILE, "pdf"), name: "Plan.pdf", bytes: 10 }];
  board.editTable("t1", { change: "row", row: "r1", order: "a0", files });
  const again: BoardOperation = {
    action: "tableEdit",
    id: "t1",
    edit: { change: "files", row: "r1", files },
  };
  // The same table already points at the file, so reordering or recovering it needs no word.
  checkOperations(board, [again], { ...AGENT, grants: [] });
  // An image does not vouch for a table: another kind pointing at it is not "the same kind".
  const other = {
    ...again,
    edit: {
      change: "files" as const,
      row: "r1",
      files: [{ asset: named(PICTURE, "png"), name: "x.png", bytes: 1, width: 1, height: 1 }],
    },
  };
  assertThrows(() => checkOperations(board, [other], { ...AGENT, grants: [] }), OperationError);
});

Deno.test("picture gate: a refusal says the same whether or not the asset exists", () => {
  const unknown = verdict([addImage("i2", named("01JB8Q6Z3V4K5M6N7P8Q9R0S9Z"))], AGENT);
  const held = verdict([addImage("i2", named(SECOND))], AGENT, [grant(SECOND, "application/pdf")]);
  assertEquals(unknown, held);
  assert(unknown !== null && unknown.message.includes(POINTER_REFUSAL));
});
