/**
 * Importing one change at a time (`CrdtDocument.importChangesInOrder`, ADR-0414 §6, #1765): the
 * compaction worker's route for a large document with many writers. It must reach exactly the
 * document `importBatch` reaches, whatever order the updates come in, and refuse damaged bytes
 * whole.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { Board, CrdtDocument, CrdtError } from "../module.ts";

/**
 * A base document and the updates three writers made on it in turns, each depending on the last.
 */
function writersInTurns(turns: number): { base: Uint8Array; updates: Uint8Array[] } {
  const shared = Board.create();
  shared.addBlock({ id: "start", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  shared.commit("start");
  const base = shared.document.exportSnapshot();
  const writers = [CrdtDocument.create(), CrdtDocument.create(), CrdtDocument.create()];
  for (const writer of writers) writer.import(base);
  const updates: Uint8Array[] = [];
  for (let turn = 0; turn < turns; turn++) {
    const writer = writers[turn % writers.length];
    if (writer === undefined) continue;
    for (const update of updates) writer.import(update);
    const before = writer.version();
    Board.open(writer).addBlock({ id: `n${turn}`, kind: "note", x: turn, y: 0, w: 1, h: 1 });
    writer.commit(`note ${turn}`);
    updates.push(writer.exportSince(before));
  }
  return { base, updates };
}

/**
 * A document opened from `base`.
 */
function openedFrom(base: Uint8Array): CrdtDocument {
  const document = CrdtDocument.create();
  document.import(base);
  return document;
}

Deno.test("importChangesInOrder: interleaved writers reach the document a batch reaches", () => {
  const { base, updates } = writersInTurns(30);
  const batch = openedFrom(base);
  batch.importBatch(updates);
  const inOrder = openedFrom(base);
  // The updates arrive last first: the order of the files on disk is no order of the changes.
  assertEquals(inOrder.importChangesInOrder([...updates].reverse()), { pending: false });
  assertEquals(inOrder.exportCanonicalSnapshot(), batch.exportCanonicalSnapshot());
  assertEquals(inOrder.changeCount(), batch.changeCount());
  assertEquals(inOrder.operationCount(), batch.operationCount());
});

Deno.test("importChangesInOrder: no updates changes nothing, and changes already held are skipped", () => {
  const { base, updates } = writersInTurns(6);
  const document = openedFrom(base);
  assertEquals(document.importChangesInOrder([]), { pending: false });
  document.importBatch(updates.slice(0, 3));
  const before = document.exportCanonicalSnapshot();
  // Half the updates are held already; the other half are carried across.
  document.importChangesInOrder(updates);
  const whole = openedFrom(base);
  whole.importBatch(updates);
  assert(before.byteLength > 0);
  assertEquals(document.exportCanonicalSnapshot(), whole.exportCanonicalSnapshot());
});

Deno.test("importChangesInOrder: a change whose dependency is missing waits, and says so", () => {
  const { base, updates } = writersInTurns(4);
  const document = openedFrom(base);
  const last = updates.at(-1);
  assert(last !== undefined);
  assertEquals(document.importChangesInOrder([last]).pending, true);
  // Nothing of the waiting change reached the document.
  assertEquals(document.exportCanonicalSnapshot(), openedFrom(base).exportCanonicalSnapshot());
});

Deno.test("hostile: damaged bytes are refused whole and the document is left as it was", () => {
  const { base, updates } = writersInTurns(4);
  const document = openedFrom(base);
  const untouched = document.exportCanonicalSnapshot();
  for (
    const damaged of [
      new Uint8Array(0),
      new Uint8Array(64).fill(0xff),
      new TextEncoder().encode('{"__proto__":{"polluted":true}}'),
      updates[0]?.slice(0, 10) ?? new Uint8Array(1),
    ]
  ) {
    const error = assertThrows(
      () => document.importChangesInOrder([...updates, damaged]),
      CrdtError,
    );
    assertEquals(error.problem, "corrupt");
    assertEquals(document.exportCanonicalSnapshot(), untouched);
  }
  assertEquals(Object.getOwnPropertyNames(Object.prototype).includes("polluted"), false);
});
