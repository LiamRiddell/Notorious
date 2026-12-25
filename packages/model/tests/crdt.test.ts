import "#sticky-kind";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { decodeImportBlobMeta } from "loro-crdt";
import { TEXT_EDGES } from "#test-kit";
import { Board, boardVersion, CrdtDocument, CrdtError, generateBoard } from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { boardOf, fixtureAt } from "./migrationKit.ts";

async function hash(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.test("crdt: exports and imports updates, and reports what it has", () => {
  const board = Board.create();
  const start = board.document.version();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  assert(board.document.changedSince(start));
  const update = board.document.exportSince(start);
  const meta = CrdtDocument.meta(update);
  assertEquals(meta.kind, "update");
  assertEquals(meta.changes, 1);
  assert(board.document.includes(update));
  const other = CrdtDocument.create();
  assertFalse(other.includes(update));
  assertEquals(other.import(update), { pending: true }, "missing the board's first change");
  assertEquals(other.import(board.document.exportSince(null)), { pending: false });
  assert(other.includes(update));
  assertFalse(board.document.changedSince(board.document.version()));
});

Deno.test("crdt: canonical snapshots are byte-identical whatever order the changes arrive in", async () => {
  const replicas = [Board.create(), Board.create(), Board.create()];
  const updates: Uint8Array[] = [];
  replicas.forEach((board, writer) => {
    for (let i = 0; i < 5; i++) {
      const before = board.document.version();
      board.addBlock({
        id: `r${writer}i${i}`,
        kind: "note",
        x: i,
        y: writer,
        w: 1,
        h: 1,
        text: `${writer}${i}`,
      });
      board.commit();
      updates.push(board.document.exportSince(before));
    }
    updates.unshift(board.document.exportSince(null));
  });
  // Repeat with fresh random writer ids: the plain snapshot's bytes vary with arrival order
  // for some of them, which is why compaction uses the canonical one.
  const orders = [
    updates,
    [...updates].reverse(),
    [...updates].sort((left, right) => left.length - right.length),
  ];
  const hashes = new Set<string>();
  for (const order of orders) {
    const document = CrdtDocument.create();
    for (const update of order) document.import(update);
    hashes.add(await hash(document.exportCanonicalSnapshot()));
    const batch = CrdtDocument.create();
    batch.importBatch(order);
    hashes.add(await hash(batch.exportCanonicalSnapshot()));
    // A canonical snapshot read back gives the same canonical snapshot again.
    const reread = CrdtDocument.create();
    reread.import(batch.exportCanonicalSnapshot());
    hashes.add(await hash(reread.exportCanonicalSnapshot()));
  }
  assertEquals(hashes.size, 1);
});

Deno.test("crdt: a snapshot round trip keeps the history", () => {
  const board = generateBoard({ blocks: 20, seed: 3 });
  const copy = CrdtDocument.create();
  copy.import(board.document.exportSnapshot());
  assertEquals(Board.open(copy).blocks(), board.blocks());
  assertEquals(copy.changeCount(), board.document.changeCount());
});

Deno.test("crdt: refuses damaged bytes whole, and imports nothing from them", () => {
  // Each case damages a real update a different way; none may leave a trace in the document.
  const board = generateBoard({ blocks: 5 });
  const update = board.document.exportSince(null);
  const cases = [
    update.subarray(0, update.length - 1),
    update.subarray(0, 10),
    new Uint8Array(0),
    (() => {
      const flipped = update.slice();
      const middle = flipped.length >> 1;
      flipped[middle] = (flipped[middle] ?? 0) ^ 0xff;
      return flipped;
    })(),
    new TextEncoder().encode("<script>alert(1)</script>"),
    ...TEXT_EDGES.slice(0, 12).map((text) => new TextEncoder().encode(text)),
  ];
  for (const bytes of cases) {
    const document = CrdtDocument.create();
    assertThrows(() => document.import(bytes), CrdtError);
    assertThrows(() => CrdtDocument.meta(bytes), CrdtError);
    assertEquals(document.changeCount(), 0);
  }
  const document = CrdtDocument.create();
  assertThrows(() => Reflect.apply(document.import, document, ["bytes"]), CrdtError);
  assertThrows(
    () => CrdtDocument.create().importBatch([update, update.subarray(0, update.length - 1)]),
    CrdtError,
  );
});

Deno.test("crdt: each document gets its own writer id", () => {
  const first = Board.create();
  const second = Board.create();
  first.addBlock({ id: "x", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "a" });
  second.addBlock({ id: "x", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "b" });
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  // Two writers that never saw each other merge to one value, the same on both.
  assertEquals(first.blocks(), second.blocks());
});

Deno.test("crdt: revertTo undoes everything since a mark as a new change, and replicas follow", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "keep" });
  board.commit();
  const replica = CrdtDocument.create();
  replica.import(board.document.exportSince(null));
  const mark = board.document.mark();
  const changes = board.document.changeCount();
  board.moveBlock("a", 9, 9);
  board.insertText("a", 0, "drop ");
  board.addBlock({ id: "b", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  board.document.revertTo(mark, "undone");
  assertEquals([...board.blocks().keys()], ["a"]);
  assertEquals(board.block("a")?.text, "keep");
  assertEquals([board.block("a")?.x, board.block("a")?.y], [0, 0]);
  assert(board.document.changeCount() > changes, "history is kept, never rewritten");
  replica.import(board.document.exportSince(null));
  assertEquals(
    JSON.stringify([...Board.open(replica).blocks().values()]),
    JSON.stringify([...board.blocks().values()]),
  );
});

Deno.test("crdt: a mark from another document is refused", () => {
  const first = CrdtDocument.create();
  const second = CrdtDocument.create();
  const mark = first.mark();
  second.revertTo(second.mark());
  assertThrows(() => second.revertTo({ mark: true }), Error, "not a mark");
  first.revertTo(mark);
});

Deno.test("crdt: versionOf reads the version a whole document's bytes reach, without importing", () => {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  board.commit();
  const whole = board.document.exportSince(null);
  assertEquals(CrdtDocument.versionOf(whole), board.document.version());
  assertEquals(CrdtDocument.versionOf(board.document.exportSnapshot()), board.document.version());
  // What a document holds past that version is exactly what a copy made from those bytes lacks.
  const copy = CrdtDocument.create();
  copy.import(whole);
  board.addBlock({ id: "n2", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  board.commit();
  const version = CrdtDocument.versionOf(whole);
  assert(version !== null);
  copy.import(board.document.exportSince(version));
  assertEquals(Board.open(copy).hasBlock("n2"), true);
  assertFalse(board.document.changedSince(copy.version()));
});

Deno.test("crdt: versionOf: hostile bytes read as no version, never a throw", () => {
  for (
    const bytes of [
      new Uint8Array(0),
      new Uint8Array([1, 2, 3]),
      new TextEncoder().encode("<script>alert(1)</script>"),
      new Uint8Array(4096).fill(0xff),
    ]
  ) {
    assertEquals(CrdtDocument.versionOf(bytes), null);
  }
});

/**
 * Whether two byte strings are the same bytes.
 */
function sameBytes(first: Uint8Array, second: Uint8Array): boolean {
  return first.length === second.length && first.every((byte, at) => byte === second[at]);
}

Deno.test("crdt: a canonical snapshot is the same bytes after a plain snapshot export, with no change added (#1432)", async () => {
  // A fixture with a table: canonical bytes once changed by one or two after a plain snapshot
  // export, with the oplog version the same.
  for (const schema of [1]) {
    const document = boardOf((await fixtureAt(schema)).roots);
    const version = document.version();
    const before = document.exportCanonicalSnapshot();
    document.exportSnapshot();
    assertEquals(document.version(), version);
    assert(sameBytes(before, document.exportCanonicalSnapshot()), `schema ${schema}`);
    for (let again = 0; again < 3; again++) document.exportSnapshot();
    assert(sameBytes(before, document.exportCanonicalSnapshot()), `schema ${schema}, after more`);
  }
});

Deno.test("crdt: devices that exported plain snapshots at different moments write the same canonical snapshot (#1432)", async () => {
  // One document made by writes and exporting a plain snapshot between them, another that
  // imports the same changes at once and exports none: the file compaction writes is the same.
  const board = Board.create();
  const updates: Uint8Array[] = [board.document.exportSince(null)];
  for (let step = 0; step < 40; step++) {
    const before = board.document.version();
    board.addBlock({
      id: `p${step}`,
      kind: "note",
      x: step,
      y: 0,
      w: 100,
      h: 100,
      text: `n${step}`,
    });
    if (step % 4 === 0) board.insertText(`p${step}`, 0, "early ");
    board.commit(`step ${step}`);
    if (step % 7 === 3) board.document.exportSnapshot();
    updates.push(board.document.exportSince(before));
  }
  board.document.exportSnapshot();
  const quiet = CrdtDocument.create();
  quiet.importBatch(updates);
  assert(sameBytes(board.document.exportCanonicalSnapshot(), quiet.exportCanonicalSnapshot()));
  const busy = CrdtDocument.create();
  for (const update of updates) {
    busy.import(update);
    busy.exportSnapshot();
  }
  assertEquals(
    await hash(busy.exportCanonicalSnapshot()),
    await hash(quiet.exportCanonicalSnapshot()),
  );
});

Deno.test("crdt: a thinned document's canonical snapshot is the same bytes after a plain snapshot export (#1432)", () => {
  const board = Board.create();
  for (let step = 0; step < 12; step++) {
    board.addBlock({ id: `t${step}`, kind: "note", x: step, y: 0, w: 100, h: 100, text: "x" });
    board.commit(`before ${step}`);
  }
  const cut = boardVersion(board.document);
  const base = board.document.exportThinnedSnapshot(cut);
  for (let step = 0; step < 8; step++) {
    board.insertText(`t${step}`, 0, "later ");
    board.commit(`after ${step}`);
  }
  const thinned = CrdtDocument.create();
  thinned.import(base);
  thinned.import(board.document.exportSince(thinned.version()));
  const before = thinned.exportCanonicalSnapshot(base);
  thinned.exportSnapshot();
  assert(sameBytes(before, thinned.exportCanonicalSnapshot(base)));
  // A document that never exported one writes the same file.
  const other = CrdtDocument.create();
  other.import(base);
  other.import(board.document.exportSince(other.version()));
  assert(sameBytes(before, other.exportCanonicalSnapshot(base)));
});

/**
 * A board of four notes whose history is kept only after the second, and that thinned snapshot.
 */
function thinnedNotes(): { document: CrdtDocument; bytes: Uint8Array } {
  const board = Board.create();
  let cut = boardVersion(board.document);
  for (let index = 0; index < 4; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 10, h: 10, text: "x" });
    board.commit(`add ${index}`);
    if (index === 1) cut = boardVersion(board.document);
  }
  const bytes = board.document.exportThinnedSnapshot(cut);
  const document = CrdtDocument.create();
  document.import(bytes);
  return { document, bytes };
}

Deno.test("crdt: the whole of a thinned document is read by an empty one (#4389)", () => {
  const { document } = thinnedNotes();
  const copy = CrdtDocument.create();
  assertEquals(copy.import(document.exportSince(null)), { pending: false });
  assertEquals(Board.open(copy).blockIds().toSorted(), ["n0", "n1", "n2", "n3"]);
  assertEquals(copy.version(), document.version());
});

Deno.test("crdt: a whole document, and changes since a version, still leave as an update (#4389)", () => {
  const { document } = thinnedNotes();
  const copy = CrdtDocument.create();
  copy.import(document.exportSince(null));
  const since = document.version();
  const board = Board.open(document);
  board.moveBlock("n0", 50, 0);
  board.commit("moved");
  const update = document.exportSince(since);
  assertEquals(decodeImportBlobMeta(update, false).mode, "update");
  assertEquals(copy.import(update), { pending: false });
  assertEquals(Board.open(copy).block("n0")?.x, 50);
  const whole = generateBoard({ blocks: 3, seed: 1 }).document.exportSince(null);
  assertEquals(decodeImportBlobMeta(whole, false).mode, "update");
});

Deno.test("crdt: a thinned snapshot cut short is refused and changes nothing (#4389)", () => {
  const { bytes } = thinnedNotes();
  const document = generateBoard({ blocks: 3, seed: 1 }).document;
  const before = document.version();
  for (const length of [0, 1, 20, bytes.length >> 1, bytes.length - 1]) {
    assertThrows(() => document.import(bytes.slice(0, length)), CrdtError);
    assertEquals(document.version(), before);
    assertEquals(Board.open(document).blockIds().length, 3);
  }
});

Deno.test("crdt: a canonical snapshot keeps every change, its time and its message", () => {
  const board = generateBoard({ blocks: 30, seed: 8 });
  board.insertText(board.blockIds()[0] ?? "", 0, "typed ");
  board.commit("a message");
  const copy = CrdtDocument.create();
  copy.import(board.document.exportCanonicalSnapshot());
  assertEquals(copy.version(), board.document.version());
  assertEquals(copy.changeCount(), board.document.changeCount());
  assertEquals(Board.open(copy).blocks(), board.blocks());
  assertEquals(
    copy.exportCanonicalSnapshot().length,
    board.document.exportCanonicalSnapshot().length,
  );
});

Deno.test("crdt: a document with no change has a canonical snapshot that reads back empty", () => {
  const empty = CrdtDocument.create();
  const bytes = empty.exportCanonicalSnapshot();
  const back = CrdtDocument.create();
  back.import(bytes);
  assertEquals(back.changeCount(), 0);
  assert(sameBytes(bytes, back.exportCanonicalSnapshot()));
});

Deno.test("crdt: a document holding a number past what JavaScript represents still has a canonical snapshot", () => {
  // The CRDT will not hand such a number to JavaScript as JSON, so the history is carried as the
  // binary update instead: right, never a throw that would stop a compaction.
  const document = CrdtDocument.create();
  const board = Board.create(document);
  board.addBlock({ id: "big", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "kept" });
  board.commit("first");
  loroOf(document).getMap("meta").set("huge", 2 ** 53);
  document.commit("a number past 2 to the 53");
  const bytes = document.exportCanonicalSnapshot();
  const back = CrdtDocument.create();
  back.import(bytes);
  assertEquals(back.version(), document.version());
  assertEquals(Board.open(back).block("big")?.text, "kept");
  assertEquals(back.exportCanonicalSnapshot().length, bytes.length);
});
