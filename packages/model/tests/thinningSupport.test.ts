/**
 * What compaction needs from a document to thin a board's history (ADR-0064, #352): telling a
 * thinned snapshot from a whole one, what a writer's chunk builds on, the history's order
 * without reading it, a canonical copy of a thinned document, and a change built on history
 * thinned away refused by name rather than as damage.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader, CrdtDocument, CrdtError, historySpans } from "../module.ts";

/**
 * Runs `run` with the clock at `time`. A document stamps each change with the clock, and
 * merges one writer's changes made close together into one, so tests space them out.
 */
function at<Result>(time: number, run: () => Result): Result {
  const now = Date.now;
  Date.now = () => time;
  try {
    return run();
  } finally {
    Date.now = now;
  }
}

/**
 * An hour, in milliseconds.
 */
const HOUR = 3_600_000;

/**
 * A board with `count` notes, each added in a change of its own an hour after the last.
 */
function boardWith(count: number, prefix = "n", from = Date.UTC(2026, 0, 1)): Board {
  const board = at(from, () => Board.create());
  for (let index = 0; index < count; index++) {
    at(from + (index + 1) * HOUR, () => {
      board.addBlock({ id: `${prefix}${index}`, kind: "note", x: index, y: 0, w: 1, h: 1 });
      board.commit(`add ${prefix}${index}`);
    });
  }
  return board;
}

/**
 * A copy of a document, whole or thinned as it is.
 */
function copyOf(document: CrdtDocument): CrdtDocument {
  const copy = CrdtDocument.create();
  copy.import(document.exportSnapshot());
  return copy;
}

/**
 * The version a document has reached, as a plain version, read from a thinned snapshot taken
 * at its end.
 */
function reached(document: CrdtDocument): Record<string, number> {
  const { start, order } = historySpans(document);
  const version: Record<string, number> = { ...start };
  for (const span of order) {
    version[span.peer] = Math.max(version[span.peer] ?? 0, span.counter + span.length);
  }
  return version;
}

Deno.test("thinning support: a thinned snapshot is told apart from a whole one and from damage", () => {
  const board = boardWith(4);
  const whole = board.document.exportSnapshot();
  const halfway = historySpans(board.document).order.slice(0, 3);
  const cut: Record<string, number> = {};
  for (const span of halfway) cut[span.peer] = span.counter + span.length;
  const thinned = board.document.exportThinnedSnapshot(cut);
  assertEquals(CrdtDocument.isThinned(thinned), true);
  assertEquals(CrdtDocument.isThinned(whole), false);
  assertEquals(CrdtDocument.isThinned(board.document.exportSince(null)), false);
  // Bytes that are not a change set at all are never a thinned snapshot.
  for (const bytes of [new Uint8Array(), new Uint8Array(64), thinned.slice(0, 10)]) {
    assertEquals(CrdtDocument.isThinned(bytes), false);
  }
});

Deno.test("thinning support: a chunk names what it builds on, the first chunk nothing", () => {
  const document = CrdtDocument.create();
  const board = Board.create(document);
  const first = document.exportSince(null);
  const saved = document.version();
  at(Date.now() + HOUR, () => {
    board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    board.commit("add a");
  });
  const second = document.exportSince(saved);
  assertEquals(document.dependenciesOf(first), {});
  assertEquals(document.dependenciesOf(second), reached(copyOfFirst(first)));
  // A snapshot is not a chunk, and bytes that are not a change set name nothing.
  assertEquals(document.dependenciesOf(document.exportSnapshot()), null);
  assertEquals(document.dependenciesOf(new Uint8Array(32)), null);
});

Deno.test("thinning support: a seen mark's version bytes read back as a plain version, damage as none", () => {
  const document = CrdtDocument.create();
  const board = Board.create(document);
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  board.commit("add a");
  assertEquals(CrdtDocument.recordOfVersion(document.version()), reached(document));
  // Bytes that are no version, and empty or oversized ones, name nothing and throw nothing.
  assertEquals(CrdtDocument.recordOfVersion(new Uint8Array([9, 9, 9])), null);
  assertEquals(CrdtDocument.recordOfVersion(new Uint8Array()), null);
  assertEquals(CrdtDocument.recordOfVersion(new Uint8Array(64).fill(255)), null);
});

/**
 * A document holding only the changes in `bytes`.
 */
function copyOfFirst(bytes: Uint8Array): CrdtDocument {
  const copy = CrdtDocument.create();
  copy.import(bytes);
  return copy;
}

Deno.test("thinning support: a chunk built on changes a document lacks, or thinned away, names nothing", () => {
  const writer = boardWith(3);
  const early = writer.document.version();
  at(Date.UTC(2026, 1, 1), () => {
    writer.addBlock({ id: "late", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    writer.commit("add late");
  });
  const chunk = writer.document.exportSince(early);
  // A document that never saw what the chunk builds on.
  assertEquals(CrdtDocument.create().dependenciesOf(chunk), null);
  // A document thinned past it: the changes it builds on are gone.
  const thinnedDocument = CrdtDocument.create();
  thinnedDocument.import(writer.document.exportThinnedSnapshot(reached(writer.document)));
  assertEquals(thinnedDocument.dependenciesOf(chunk), null);
});

Deno.test("thinning support: a change built on history thinned away is refused as history_trimmed", () => {
  const board = boardWith(2);
  // A device that took a copy here, and edits it after the board has moved on.
  const behind = copyOf(board.document);
  at(Date.UTC(2026, 0, 2), () => {
    board.addBlock({ id: "later", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    board.commit("add later");
  });
  const behindBoard = Board.open(behind);
  const before = behind.version();
  behindBoard.addBlock({ id: "b", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  behindBoard.commit("add b");
  const edit = behind.exportSince(before);
  // The board thinned at its end cannot take it; the board whole can.
  assertEquals(copyOf(board.document).import(edit), { pending: false });
  const thinned = CrdtDocument.create();
  thinned.import(board.document.exportThinnedSnapshot(reached(board.document)));
  const error = assertThrows(() => thinned.import(edit), CrdtError);
  assertEquals(error.problem, "history_trimmed");
  const batch = assertThrows(() => thinned.importBatch([edit]), CrdtError);
  assertEquals(batch.problem, "history_trimmed");
  // Damage is still damage.
  const damaged = assertThrows(() => thinned.import(new Uint8Array(40).fill(7)), CrdtError);
  assertEquals(damaged.problem, "corrupt");
});

Deno.test("thinning support: the history's order matches the reader's, start and start time too", () => {
  const board = boardWith(6);
  const spans = historySpans(board.document);
  assertEquals(spans.start, {});
  assertEquals(spans.startTime, 0);
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const changes = reader.read(100);
  reader.free();
  assertEquals(
    spans.order,
    changes.map(({ peer, counter, length, time }) => ({ peer, counter, length, time })),
  );
  // Thinned halfway: the order is what comes after the cut, the start time the cut's latest.
  const cut: Record<string, number> = {};
  for (const span of spans.order.slice(0, 3)) cut[span.peer] = span.counter + span.length;
  const thinned = CrdtDocument.create();
  thinned.import(board.document.exportThinnedSnapshot(cut));
  const after = historySpans(thinned);
  assertEquals(after.start, thinned.historyStart());
  const thinnedReader = BoardHistoryReader.open(thinned.exportSnapshot());
  assertEquals(after.startTime, present(thinnedReader.rootChange()).time);
  assertEquals(after.order.length, thinnedReader.total);
  thinnedReader.free();
});

/**
 * A thinned base, two later edits made on copies of it, and two devices that open the base and
 * take the edits in opposite orders.
 */
function devicesOnThinnedBase(): {
  base: Uint8Array;
  deviceA: CrdtDocument;
  deviceB: CrdtDocument;
} {
  const board = boardWith(4);
  const base = board.document.exportThinnedSnapshot(reached(board.document));
  const open = () => {
    const device = CrdtDocument.create();
    device.import(base);
    return device;
  };
  const editOf = (id: string, time: number) => {
    const copy = open();
    const before = copy.version();
    at(time, () => {
      const edited = Board.open(copy);
      edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 1, h: 1 });
      edited.commit(`add ${id}`);
    });
    return copy.exportSince(before);
  };
  const leftEdit = editOf("left", Date.UTC(2026, 0, 2));
  const rightEdit = editOf("right", Date.UTC(2026, 0, 3));
  const deviceA = open();
  deviceA.import(leftEdit);
  deviceA.import(rightEdit);
  const deviceB = open();
  deviceB.importBatch([rightEdit, leftEdit]);
  return { base, deviceA, deviceB };
}

Deno.test("thinning support: a thinned document's canonical copy on its base is the same bytes on every device", () => {
  // The order changes arrive in shapes a thinned snapshot's bytes, so this is run many times.
  for (let run = 0; run < 20; run++) {
    const { base, deviceA, deviceB } = devicesOnThinnedBase();
    const canonicalA = deviceA.exportCanonicalSnapshot(base);
    assertEquals(canonicalA, deviceB.exportCanonicalSnapshot(base), `run ${run}`);
    assertEquals(CrdtDocument.isThinned(canonicalA), true);
    const reopened = CrdtDocument.create();
    reopened.import(canonicalA);
    assertEquals(reopened.historyStart(), deviceA.historyStart());
    assertEquals(Board.open(reopened).blocks().size, 6);
  }
});

Deno.test("thinning support: a canonical copy without a fitting base stays thinned, the same content", () => {
  const { base, deviceA } = devicesOnThinnedBase();
  const elsewhere = boardWith(2, "x").document;
  // No base, damage, a whole snapshot, and a thinned snapshot with another start: each falls
  // back to thinning again at the document's own start.
  const wrongBases = [
    null,
    new Uint8Array(40).fill(7),
    base.slice(0, 12),
    elsewhere.exportSnapshot(),
    elsewhere.exportThinnedSnapshot(reached(elsewhere)),
  ];
  for (const wrong of wrongBases) {
    const copy = deviceA.exportCanonicalSnapshot(wrong);
    assertEquals(CrdtDocument.isThinned(copy), true);
    const reopened = CrdtDocument.create();
    reopened.import(copy);
    assertEquals(reopened.historyStart(), deviceA.historyStart());
    assertEquals(
      [...Board.open(reopened).blocks().keys()].sort(),
      [
        ...Board.open(deviceA).blocks().keys(),
      ].sort(),
    );
  }
  // A whole document never takes a base: its canonical copy keeps every change.
  const whole = boardWith(2).document;
  assertEquals(whole.exportCanonicalSnapshot(base), whole.exportCanonicalSnapshot());
  assertEquals(CrdtDocument.isThinned(whole.exportCanonicalSnapshot(base)), false);
});

Deno.test("thinning support: hostile bytes never reach a prototype and never throw", async () => {
  const document = boardWith(2).document;
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const bytes = new TextEncoder().encode(JSON.stringify({ [word]: 1 }));
      assertEquals(CrdtDocument.isThinned(bytes), false, word);
      assertEquals(document.dependenciesOf(bytes), null, word);
    }
  });
  assert(Object.keys(historySpans(document).start).length === 0);
});
