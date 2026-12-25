/**
 * What an open document lacks of its crash journal (journalGaps.ts, #4342): the records it can't
 * place are answered and the rest taken in, whatever order they come in; a record that is no update
 * at all is skipped and never waited for; one the document can't be read with never hides the others;
 * a journal that could not be read is told from an empty one, read again until it can be and logged
 * once for each reason; what was read late is taken in and stays in the file until a save holds it;
 * and a journal is emptied but for what its document lacks, by a worker that writes to no other
 * worker's file and to nothing once it was asked to stop.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { CrdtDocument, ThreadIndex } from "@notorious/model";
import { adoptWorkerLife, forgetWorkerLife, lifeMessage, newWorkerLife } from "@notorious/protocol";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  BoardJournal,
  JournalGaps,
  newId,
  NOTHING_READ,
  recordsLackedBy,
  replaceJournal,
  takeInReadable,
  takeInRecords,
  tryRead,
  WRITING_SUFFIX,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Three updates of one thread index, each built on the one before.
 */
function threeInOrder(): [Uint8Array, Uint8Array, Uint8Array] {
  const document = CrdtDocument.create();
  const index = ThreadIndex.open(document);
  const author = { kind: "agent", name: "Planner" } as const;
  const next = (thread: string, at: number): Uint8Array => {
    const before = at === 1 ? null : document.version();
    index.record([{ thread, board: BOARD, at, author }]);
    return document.exportSince(before);
  };
  return [next("t1", 1), next("t2", 2), next("t3", 3)];
}

/**
 * The threads an index holds, sorted.
 */
function threadsOf(document: CrdtDocument): string[] {
  return ThreadIndex.open(document).list(null).map((thread) => thread.id).sort();
}

/**
 * Runs `body` with every logged error collected, and off the terminal.
 */
async function logged(body: () => Promise<void> | void): Promise<string[]> {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    await body();
  } finally {
    restore();
  }
  return lines;
}

/**
 * A fresh folder, removed after `run`.
 */
async function withFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-gaps-" }));
  try {
    await run(folder);
  } finally {
    await removeWithRetry(folder);
  }
}

Deno.test("journal gaps: records are taken in, and the ones that can't be placed are answered", async () => {
  const [one, two, three] = threeInOrder();
  const document = CrdtDocument.create();
  assertEquals(takeInRecords(document, []), []);
  assertEquals(takeInRecords(document, [one]), []);
  const lines = await logged(() => {
    // `three` builds on `two`, which is not here.
    assertEquals(takeInRecords(document, [three]), [three]);
  });
  assertEquals(lines.length, 1);
  assert(lines[0]?.includes("build on ones not here"), lines[0]);
  assertEquals(threadsOf(document), ["t1"]);
  // One that waits only for a later record of the same journal is placed by the end.
  const other = CrdtDocument.create();
  assertEquals(await logged(() => assertEquals(takeInRecords(other, [one, three, two]), [])), []);
  assertEquals(threadsOf(other), ["t1", "t2", "t3"]);
  // Records the document holds already go in again harmlessly.
  assertEquals(takeInRecords(other, [one, two]), []);
});

Deno.test("journal gaps: adversarial: what is no update is skipped and logged, and never waited for", async () => {
  const [one] = threeInOrder();
  const document = CrdtDocument.create();
  const damaged = one.slice();
  damaged[damaged.length - 1] = (damaged.at(-1) ?? 0) ^ 0xff;
  const hostile = [
    new Uint8Array(0),
    new Uint8Array([1, 2, 3]),
    damaged,
    new TextEncoder().encode("<script>alert(1)</script>"),
  ];
  const lines = await logged(() => {
    assertEquals(takeInRecords(document, [...hostile, one]), []);
  });
  assertEquals(lines.length, hostile.length);
  assertEquals(threadsOf(document), ["t1"], "the rest still count");
  assertEquals(recordsLackedBy(document, hostile), []);
  assertEquals(recordsLackedBy(CrdtDocument.create(), [one]), [one]);
});

Deno.test("journal gaps: an edit built on history that was thinned away is kept (#4349)", async () => {
  const document = CrdtDocument.create();
  const index = ThreadIndex.open(document);
  const author = { kind: "agent", name: "Planner" } as const;
  index.record([{ thread: "t1", board: BOARD, at: 1, author }]);
  // The device away: its edit builds on the start of the history.
  const away = CrdtDocument.create();
  away.import(document.exportSince(null));
  const before = away.version();
  ThreadIndex.open(away).record([{ thread: "late", board: BOARD, at: 2, author }]);
  const late = away.exportSince(before);
  index.record([{ thread: "t3", board: BOARD, at: 3, author }]);
  // Another device keeps only what is newer.
  const cut = present(CrdtDocument.recordOfVersion(document.version()));
  index.record([{ thread: "t4", board: BOARD, at: 4, author }]);
  const thinned = CrdtDocument.create();
  thinned.import(document.exportThinnedSnapshot(cut));
  await logged(() => assertEquals(takeInRecords(thinned, [late]), [late]));
});

Deno.test("journal gaps: a journal that can't be read is told from one that is empty, and read again", async () => {
  const gaps = new JournalGaps();
  const board = newId();
  const lines = await logged(async () => {
    const read = await tryRead(() => Promise.reject(new Deno.errors.PermissionDenied("in use")));
    assertEquals(read, { records: [], unread: "in use" });
    gaps.opened(board, read, []);
  });
  assertEquals(lines.length, 1);
  assertEquals([gaps.isUnread(board), gaps.unreadNames], [true, [board]]);
  // Each health check tries again. The same reason is not logged again, another one is.
  const more = await logged(async () => {
    for (const why of ["in use", "in use", "gone wrong", "gone wrong"]) {
      await gaps.readAgain(board, () => Promise.reject(new Error(why)));
    }
  });
  assertEquals(more.length, 1);
  assert(more[0]?.includes("gone wrong"), more[0]);
  assertEquals([gaps.isUnread(board), gaps.lateNames, gaps.kept(board)], [true, [], []]);
  const records = [new Uint8Array([1]), new Uint8Array([2])];
  await gaps.readAgain(board, () => Promise.resolve(records));
  assertEquals([gaps.isUnread(board), gaps.lateNames], [false, [board]]);
  assertEquals(gaps.kept(board), records);
  // Read once, it is not read again.
  await gaps.readAgain(board, () => Promise.reject(new Error("never asked")));
  // What it can't place at its next opening is kept and asks for nothing more.
  gaps.lacks(board, records);
  assertEquals([gaps.kept(board), gaps.lateNames], [records, []]);
  gaps.close(board);
  assertEquals([gaps.kept(board), gaps.isUnread(board)], [[], false]);
  gaps.opened(board, NOTHING_READ, []);
  assertEquals([gaps.unreadNames, gaps.lateNames], [[], []]);
});

Deno.test("journal gaps: adversarial: prototype names are names like any other", async () => {
  await expectPrototypeUntouched(() => {
    const gaps = new JournalGaps();
    for (const word of PROTOTYPE_WORDS) {
      assertEquals([gaps.isUnread(word), gaps.kept(word), gaps.lateNames], [false, [], []]);
      gaps.opened(word, { records: [], unread: "in use" }, []);
      assert(gaps.isUnread(word));
    }
  });
});

Deno.test("journal gaps: what was read late is taken in, and stays in the file until a save holds it", async () => {
  const [one, two, three] = threeInOrder();
  const gaps = new JournalGaps();
  const board = newId();
  const document = CrdtDocument.create();
  document.import(one);
  gaps.opened(board, { records: [], unread: "in use" }, []);
  assertEquals(gaps.takeInLate(board, document, threadsOf), false, "nothing is known yet");
  gaps.settle(board, document);
  assert(gaps.isUnread(board), "a save says nothing about a journal nobody read");
  // The file holds what the document has already, too: it asks for nothing.
  await gaps.readAgain(board, () => Promise.resolve([one, two, three]));
  gaps.settle(board, document);
  assertEquals(gaps.lateNames, [board], "a save before it is taken in changes nothing");
  assertEquals(gaps.takeInLate(board, document, threadsOf), true);
  assertEquals(threadsOf(document), ["t1", "t2", "t3"]);
  assertEquals([gaps.kept(board), gaps.lateNames], [[two, three], []], "no chunk holds them yet");
  assertEquals(gaps.takeInLate(board, document, threadsOf), false, "it is taken in once");
  gaps.settle(board, document);
  assertEquals(gaps.kept(board), []);
  // A journal the document turns out to hold whole.
  gaps.opened(board, { records: [], unread: "in use" }, []);
  await gaps.readAgain(board, () => Promise.resolve([one, two]));
  assertEquals(gaps.takeInLate(board, document, threadsOf), false);
  assertEquals([gaps.kept(board), gaps.lateNames], [[], []]);
});

Deno.test("journal gaps: a late change that can't be placed stays, and the ones beside it come in", async () => {
  const [one, two, three] = threeInOrder();
  const gaps = new JournalGaps();
  const board = newId();
  const document = CrdtDocument.create();
  gaps.opened(board, { records: [], unread: "in use" }, []);
  await gaps.readAgain(board, () => Promise.resolve([three, one]));
  await logged(() => {
    assertEquals(gaps.takeInLate(board, document, () => {}), true);
  });
  gaps.settle(board, document);
  assertEquals(gaps.kept(board), [three]);
  // What it builds on arrives another way: the next save lets the file go of it.
  document.import(two);
  gaps.settle(board, document);
  assertEquals([gaps.kept(board), threadsOf(document)], [[], ["t1", "t2", "t3"]]);
});

Deno.test("journal gaps: adversarial: a record the document can't be read with hides none of the others", async () => {
  const [one, two, three] = threeInOrder();
  const document = CrdtDocument.create();
  document.import(one);
  // This build can't read an index with `t2` in it, and `t3` builds on that.
  const opens = (copy: CrdtDocument) => {
    if (threadsOf(copy).includes("t2")) throw new Error("a schema this build can't read");
  };
  const other = CrdtDocument.create();
  other.import(one);
  const before = other.version();
  const author = { kind: "agent", name: "Planner" } as const;
  ThreadIndex.open(other).record([{ thread: "t4", board: BOARD, at: 4, author }]);
  const four = other.exportSince(before);
  const lines = await logged(() => {
    const garbage = new Uint8Array([1, 2, 3]);
    assertEquals(takeInReadable(document, [two, garbage, four, three], opens), [two, three]);
  });
  assertEquals(threadsOf(document), ["t1", "t4"], "the document is never left unreadable");
  assert(lines.some((line) => line.includes("a schema this build can't read")), lines.join("\n"));
  assertEquals(takeInReadable(document, [], () => assert(false, "nothing to look at")), []);
});

Deno.test("journal gaps: a journal is emptied but for what its board lacks", async () => {
  await withFolder(async (folder) => {
    const journal = new BoardJournal(folder);
    const board = newId();
    const [saved, waiting] = [new Uint8Array([1]), new Uint8Array([2])];
    for (const record of [waiting, saved]) assert(await journal.append(board, record));
    journal.gaps.lacks(board, [waiting]);
    await journal.clear(board);
    assertEquals(await journal.read(board), [waiting]);
    // It never grows past what is lacked, however many saves follow, and what comes after is whole.
    for (let save = 0; save < 3; save++) {
      assert(await journal.append(board, saved));
      assertEquals(await journal.read(board), [waiting, saved]);
      await journal.clear(board);
    }
    assertEquals(await journal.read(board), [waiting]);
    assertEquals([...Deno.readDirSync(folder)].length, 1, "nothing is left beside it");
    // Closed while a clear asked for before it still waits its turn: the clear keeps it all the same.
    const [cleared, released] = [journal.clear(board), journal.release(board)];
    await Promise.all([cleared, released]);
    assertEquals(await journal.read(board), [waiting]);
    assertEquals(journal.problem, null);
  });
});

Deno.test("journal gaps: a journal the disk won't replace keeps everything, and the next clear goes on", async () => {
  await withFolder(async (folder) => {
    const journal = new BoardJournal(folder);
    const board = newId();
    const [saved, waiting] = [new Uint8Array([1]), new Uint8Array([2])];
    for (const record of [waiting, saved]) await journal.append(board, record);
    journal.gaps.lacks(board, [waiting]);
    const { rename } = Deno;
    Deno.rename = () => Promise.reject(new Deno.errors.PermissionDenied("in use"));
    try {
      await journal.clear(board);
    } finally {
      Deno.rename = rename;
    }
    assertEquals(await journal.read(board), [waiting, saved]);
    assertEquals(journal.problem, "in use");
    await journal.clear(board);
    assertEquals(await journal.read(board), [waiting]);
    assertEquals(journal.problem, null, "a clear that goes through ends the problem");
  });
});

Deno.test("journal gaps: a removal that goes through ends the problem of the write before it", async () => {
  await withFolder(async (folder) => {
    let full = false;
    const journal = new BoardJournal(folder, async (path, bytes) => {
      if (full) throw new Error("There is not enough space on the disk. (os error 112)");
      await Deno.writeFile(path, bytes, { append: true, create: true });
    });
    const board = newId();
    await journal.append(board, new Uint8Array([1]));
    full = true;
    assertEquals(await journal.append(board, new Uint8Array([2])), false);
    assert(journal.problem !== null);
    // A chunk holds both batches now, so nothing is unprotected any more.
    await journal.clear(board);
    assertEquals(journal.problem, null);
  });
});

Deno.test("journal gaps: a worker replaced in the middle of a write leaves the new one's file alone", async () => {
  await withFolder(async (folder) => {
    const path = join(folder, "one.journal");
    const text = (words: string) => new TextEncoder().encode(words);
    const { writeFile, rename } = Deno;
    const [writing, letWrite] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const life = newWorkerLife();
    adoptWorkerLife(lifeMessage(life));
    let first = true;
    Deno.writeFile = async (file, bytes, options) => {
      if (first) {
        first = false;
        writing.resolve();
        await letWrite.promise;
      }
      await writeFile(file, bytes, options);
    };
    try {
      // The old worker is in its write when it is asked to stop, and the new one starts its own.
      const old = replaceJournal(path, text("the old worker's"), "old");
      await writing.promise;
      Deno.rename = async (from, to) => {
        // Between the new worker's write and its move, the old one's write lands.
        Atomics.store(life, 1, 1);
        letWrite.resolve();
        await old;
        await rename(from, to);
      };
      await replaceJournal(path, text("the new worker's, told done"), "new");
    } finally {
      Deno.writeFile = writeFile;
      Deno.rename = rename;
      forgetWorkerLife();
    }
    assertEquals(await Deno.readTextFile(path), "the new worker's, told done");
    assertEquals([...Deno.readDirSync(folder)].map((entry) => entry.name), ["one.journal"]);
  });
});

Deno.test("journal gaps: a worker asked to stop replaces no journal and leaves nothing beside it", async () => {
  await withFolder(async (folder) => {
    const path = join(folder, "one.journal");
    const life = newWorkerLife();
    adoptWorkerLife(lifeMessage(life));
    try {
      Atomics.store(life, 1, 1);
      await replaceJournal(path, new Uint8Array([1]), "old");
    } finally {
      forgetWorkerLife();
    }
    assertEquals([...Deno.readDirSync(folder)], []);
    await replaceJournal(path, new Uint8Array([2]), "new");
    assertEquals(await Deno.readFile(path), new Uint8Array([2]));
    assert(!path.endsWith(WRITING_SUFFIX));
  });
});
