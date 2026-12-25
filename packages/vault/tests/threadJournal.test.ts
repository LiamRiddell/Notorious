/**
 * The thread documents' crash journal (threadJournal.ts, #829): a journal is named only by a
 * thread's vault id or the index's name, each write replaces the one before with the
 * document's unsaved changes, writes asked for at once share one, a clear runs after the
 * writes before it, a journal cut short or damaged reads as none, a half-written file is never
 * read and goes at the next start, a folder that cannot be written is remembered rather than
 * thrown, what the open document lacks of its journal follows its unsaved changes, and a worker
 * asked to stop leaves every journal to the one that takes its place.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { join } from "@std/path";
import {
  expectPrototypeUntouched,
  PATH_ESCAPES,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { CrdtDocument, ThreadIndex } from "@notorious/model";
import { adoptWorkerLife, forgetWorkerLife, lifeMessage, newWorkerLife } from "@notorious/protocol";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  encodeRecord,
  encodeThreadJournal,
  JOURNAL_SUFFIX,
  MAX_JOURNAL_BYTES,
  newId,
  RECORD_HEADER,
  THREAD_INDEX_JOURNAL,
  ThreadJournal,
  WRITING_SUFFIX,
} from "../module.ts";

/**
 * A fresh folder for a journal, removed after `run`.
 */
async function withFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-thread-journal-" }));
  try {
    await run(join(root, "threads"));
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * The names of the files in `folder`, sorted, or none when it is not there.
 */
function filesIn(folder: string): string[] {
  try {
    return [...Deno.readDirSync(folder)].map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A Loro update of a fresh thread index recording `thread` at `at`.
 */
function recordOf(thread: string, at: number): Uint8Array {
  const document = CrdtDocument.create();
  const author = { kind: "agent", name: "Planner" } as const;
  ThreadIndex.open(document).record([{ thread, board: BOARD, at, author }]);
  return document.exportSince(null);
}

Deno.test("thread journal: a journal is named only by a thread's vault id or the index's name", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const thread = newId();
    assertEquals(journal.pathOf(thread), join(folder, `${thread}${JOURNAL_SUFFIX}`));
    assertEquals(
      journal.pathOf(THREAD_INDEX_JOURNAL),
      join(folder, `${THREAD_INDEX_JOURNAL}${JOURNAL_SUFFIX}`),
    );
    const refused = [
      ...PROTOTYPE_WORDS,
      ...PATH_ESCAPES,
      "",
      "INDEX",
      "index.journal",
      " index",
      thread.toLowerCase(),
      `${thread}0`,
      // A Cyrillic A and a zero-width space make a name that looks like an id and is not one.
      `А${thread.slice(1)}`,
      `${thread.slice(0, 25)}​`,
      "t-planner",
    ];
    await expectPrototypeUntouched(() => {
      for (const name of refused) assertThrows(() => journal.pathOf(name), Error, "vault id");
      for (const name of refused) {
        assertThrows(() => journal.write(name, () => new Uint8Array([1])), Error, "vault id");
      }
    });
    for (const value of [null, undefined, 7, {}, ["index"]]) {
      assertThrows(() => Reflect.apply(journal.pathOf, journal, [value]), Error, "vault id");
    }
    // Nothing was written for any refused name.
    assertEquals(filesIn(folder), []);
  });
});

Deno.test("thread journal: each write replaces the one before, and null removes it", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const thread = newId();
    await journal.write(thread, () => new Uint8Array([1, 2, 3]));
    await journal.write(thread, () => new Uint8Array([4, 5]));
    assertEquals(await journal.read(thread), [new Uint8Array([4, 5])]);
    // Its name and the latest changes, never a growing list.
    const bytes = await Deno.readFile(journal.pathOf(thread));
    assertEquals(bytes, encodeThreadJournal(thread, new Uint8Array([4, 5])));
    assertEquals(bytes.byteLength, 2 * RECORD_HEADER + thread.length + 2);
    // The index has its own file, and an empty update is a record like any other.
    await journal.write(THREAD_INDEX_JOURNAL, () => new Uint8Array(0));
    assertEquals(await journal.read(THREAD_INDEX_JOURNAL), [new Uint8Array(0)]);
    // Nothing unsaved means nothing to keep.
    await journal.write(thread, () => null);
    assertEquals(await journal.read(thread), []);
    assertEquals(filesIn(folder), [`${THREAD_INDEX_JOURNAL}${JOURNAL_SUFFIX}`]);
    assertEquals(journal.problem, null);
  });
});

Deno.test("thread journal: writes asked for at once share one, which reads the latest changes", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const thread = newId();
    let latest = 0;
    let reads = 0;
    const unsaved = () => {
      reads++;
      return new Uint8Array([latest]);
    };
    const writes: Promise<boolean>[] = [];
    for (let index = 1; index <= 200; index++) {
      latest = index;
      writes.push(journal.write(thread, unsaved));
    }
    await Promise.all(writes);
    assertEquals(await journal.read(thread), [new Uint8Array([200])]);
    assert(reads <= 2, `the unsaved changes were read ${reads} times`);
  });
});

Deno.test("thread journal: a clear runs after the writes before it, and a write after it is kept", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const thread = newId();
    const before = journal.write(thread, () => new Uint8Array([1]));
    const cleared = journal.clear(thread);
    const after = journal.write(thread, () => new Uint8Array([2]));
    await Promise.all([before, cleared, after]);
    assertEquals(await journal.read(thread), [new Uint8Array([2])]);
    await journal.clear(thread);
    assertEquals(await journal.read(thread), []);
    // Clearing a journal that is not there changes nothing.
    await journal.clear(thread);
    assertEquals(journal.problem, null);
  });
});

Deno.test("thread journal: a journal cut short, damaged or not a journal reads as none", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const thread = newId();
    await Deno.mkdir(folder, { recursive: true });
    const whole = encodeThreadJournal(thread, new Uint8Array([9, 9, 9, 9]));
    const damaged = whole.slice();
    damaged[whole.byteLength - 1] = 8;
    const huge = new Uint8Array(RECORD_HEADER);
    new DataView(huge.buffer).setUint32(0, 0xffffffff, true);
    const cases = [
      whole.subarray(0, whole.byteLength - 2),
      whole.subarray(0, 3),
      damaged,
      huge,
      new Uint8Array(0),
      // The changes alone, without the journal's name, as a board journal would hold them.
      encodeRecord(new Uint8Array([9, 9, 9, 9])),
      new TextEncoder().encode("<script>alert(1)</script>"),
    ];
    for (const bytes of cases) {
      await Deno.writeFile(journal.pathOf(thread), bytes);
      assertEquals(await journal.read(thread), []);
    }
    await Deno.writeFile(journal.pathOf(thread), whole);
    assertEquals(await journal.read(thread), [new Uint8Array([9, 9, 9, 9])]);
  });
});

Deno.test("thread journal: a journal moved under another document's name reads as none", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const [thread, other] = [newId(), newId()];
    await journal.write(other, () => new Uint8Array([7]));
    await Deno.copyFile(journal.pathOf(other), journal.pathOf(thread));
    await Deno.copyFile(journal.pathOf(other), journal.pathOf(THREAD_INDEX_JOURNAL));
    assertEquals(await journal.read(thread), []);
    assertEquals(await journal.read(THREAD_INDEX_JOURNAL), []);
    assertEquals(await journal.read(other), [new Uint8Array([7])]);
  });
});

Deno.test("thread journal: a half-written file is never read, and is gone at the next start", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const thread = newId();
    await journal.write(thread, () => new Uint8Array([1]));
    // A crash between writing the new journal and moving it into place leaves the old one.
    const writing = `${journal.pathOf(thread)}.${newId()}${WRITING_SUFFIX}`;
    await Deno.writeFile(writing, encodeThreadJournal(thread, new Uint8Array([2])).subarray(0, 5));
    await Deno.writeTextFile(join(folder, "stray.txt"), "not a journal");
    assertEquals(await journal.read(thread), [new Uint8Array([1])]);
    await journal.write(thread, () => new Uint8Array([3]));
    assertEquals(await journal.read(thread), [new Uint8Array([3])]);
    await new ThreadJournal(folder).prune();
    assertEquals(filesIn(folder), [`${thread}${JOURNAL_SUFFIX}`, "stray.txt"]);
    assertEquals(await journal.read(thread), [new Uint8Array([3])]);
    // A vault with no thread journal has nothing to remove.
    await new ThreadJournal(join(folder, "none")).prune();
  });
});

Deno.test("thread journal: a folder that cannot be written is remembered, never thrown", async () => {
  await withFolder(async (folder) => {
    // A file where the folder should be makes every write fail, as a full disk would.
    await Deno.mkdir(join(folder, ".."), { recursive: true });
    await Deno.writeTextFile(folder, "in the way");
    const journal = new ThreadJournal(folder);
    const thread = newId();
    await journal.write(thread, () => new Uint8Array([1]));
    const problem = journal.problem;
    assert(problem !== null);
    assertEquals(await journal.read(thread), []);
    // Linux reports the path as not a folder and Windows as not found. Either way no journal is
    // there, so a clear has nothing to fail at, and proves nothing about the next write either.
    await journal.clear(thread);
    assertEquals(journal.problem, problem);
    // Once the folder can be made, the next write goes through and the problem is gone.
    await Deno.remove(folder);
    await journal.write(thread, () => new Uint8Array([2]));
    assertEquals(journal.problem, null);
    assertEquals(await journal.read(thread), [new Uint8Array([2])]);
  });
});

Deno.test("thread journal: a file where its folder should be is no journal, so a write says it failed (#4524)", async () => {
  await withFolder(async (folder) => {
    await Deno.mkdir(join(folder, ".."), { recursive: true });
    await Deno.writeTextFile(folder, "in the way");
    const journal = new ThreadJournal(folder);
    const thread = newId();
    const { readFile } = Deno;
    // As Linux and macOS answer it, on every system these tests run on.
    Deno.readFile = () => Promise.reject(new Deno.errors.NotADirectory("os error 20"));
    try {
      const read = await journal.tryRead(thread);
      assertEquals(read, { records: [], unread: null });
      journal.gaps.opened(thread, read, []);
      assertEquals(await journal.write(thread, () => new Uint8Array([1])), false);
      assert(journal.problem !== null);
      assertEquals(journal.gaps.unreadNames, []);
    } finally {
      Deno.readFile = readFile;
    }
  });
});

Deno.test("thread journal: a removal that goes through ends the problem of the write before it", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const thread = newId();
    await journal.write(thread, () => new Uint8Array([1]));
    await journal.write(thread, () => new Uint8Array(MAX_JOURNAL_BYTES + 1));
    assert(journal.problem !== null);
    await journal.clear(thread);
    assertEquals([journal.problem, await journal.read(thread)], [null, []]);
  });
});

Deno.test("thread journal: changes past the limit are refused by name and the last journal kept", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    await journal.write(THREAD_INDEX_JOURNAL, () => new Uint8Array([1]));
    await journal.write(THREAD_INDEX_JOURNAL, () => new Uint8Array(MAX_JOURNAL_BYTES + 1));
    assert(journal.problem?.includes("larger than a journal holds"), String(journal.problem));
    assertEquals(await journal.read(THREAD_INDEX_JOURNAL), [new Uint8Array([1])]);
  });
});

Deno.test("thread journal: what the open document lacks stays behind its changes, whatever is saved", async () => {
  await withFolder(async (folder) => {
    const journal = new ThreadJournal(folder);
    const thread = newId();
    const [changes, lacked] = [new Uint8Array([1]), new Uint8Array([2])];
    journal.gaps.lacks(thread, [lacked]);
    await journal.write(thread, () => changes);
    assertEquals(await journal.read(thread), [changes, lacked]);
    // Its name, the changes, then what is lacked: an earlier build reads the first two.
    assertEquals(
      await Deno.readFile(journal.pathOf(thread)),
      encodeThreadJournal(thread, changes, lacked),
    );
    await journal.write(thread, () => null);
    assertEquals(await journal.read(thread), [lacked]);
    // The thread is let go while a clear waits its turn: the clear keeps it all the same.
    await Promise.all([journal.clear(thread), journal.release(thread)]);
    assertEquals(await journal.read(thread), [lacked]);
    assertEquals([journal.gaps.kept(thread), journal.problem], [[], null]);
  });
});

Deno.test("thread journal: a journal that can't be read is left as it is, then taken in", async () => {
  await withFolder(async (folder) => {
    const [kept, more] = [recordOf("t1", 1), recordOf("t2", 2)];
    const before = new ThreadJournal(folder);
    await before.write(THREAD_INDEX_JOURNAL, () => kept);
    const journal = new ThreadJournal(folder);
    const document = CrdtDocument.create();
    document.import(more);
    const { readFile } = Deno;
    const restoreLog = routeErrorLog(() => {});
    const opens = (copy: CrdtDocument) => ThreadIndex.open(copy);
    Deno.readFile = () => Promise.reject(new Deno.errors.PermissionDenied("in use"));
    try {
      const read = await journal.tryRead(THREAD_INDEX_JOURNAL);
      journal.gaps.opened(THREAD_INDEX_JOURNAL, read, []);
      // Neither a write nor a clear touches it, and neither is a save that failed.
      await journal.write(THREAD_INDEX_JOURNAL, () => more);
      await journal.clear(THREAD_INDEX_JOURNAL);
      assertEquals(await journal.takeInLate(THREAD_INDEX_JOURNAL, document, opens), false);
      assertEquals([journal.problem, journal.gaps.unreadNames], [null, [THREAD_INDEX_JOURNAL]]);
    } finally {
      Deno.readFile = readFile;
      restoreLog();
    }
    assertEquals(await journal.read(THREAD_INDEX_JOURNAL), [kept]);
    // Let go of: the next write keeps it beside the changes, and the open index takes it in.
    await journal.write(THREAD_INDEX_JOURNAL, () => more);
    assertEquals(await journal.read(THREAD_INDEX_JOURNAL), [more, kept]);
    assertEquals(await journal.takeInLate(THREAD_INDEX_JOURNAL, document, opens), true);
    assertEquals(ThreadIndex.open(document).list(null).map((one) => one.id).sort(), ["t1", "t2"]);
    assertEquals(journal.gaps.kept(THREAD_INDEX_JOURNAL), [], "the index lacks nothing now");
    assertEquals(await journal.takeInLate(THREAD_INDEX_JOURNAL, document, opens), false);
  });
});

Deno.test("thread journal: adversarial: late changes the document can't be read with stay in the file", async () => {
  await withFolder(async (folder) => {
    const kept = recordOf("t1", 1);
    await new ThreadJournal(folder).write(THREAD_INDEX_JOURNAL, () => kept);
    const journal = new ThreadJournal(folder);
    journal.gaps.opened(THREAD_INDEX_JOURNAL, { records: [], unread: "in use" }, []);
    const document = CrdtDocument.create();
    const restoreLog = routeErrorLog(() => {});
    try {
      const refuses = () => {
        throw new Error("a schema this build can't read");
      };
      assertEquals(await journal.takeInLate(THREAD_INDEX_JOURNAL, document, refuses), false);
    } finally {
      restoreLog();
    }
    assertEquals(ThreadIndex.open(document).list(null), [], "the open document is as it was");
    await journal.clear(THREAD_INDEX_JOURNAL);
    assertEquals(await journal.read(THREAD_INDEX_JOURNAL), [kept]);
  });
});

Deno.test("thread journal: a worker asked to stop replaces and removes nothing (#4342)", async () => {
  await withFolder(async (folder) => {
    const [old, fresh] = [new ThreadJournal(folder), new ThreadJournal(folder)];
    const thread = newId();
    const told = new Uint8Array([7]);
    await old.write(thread, () => new Uint8Array([1]));
    // The worker that takes its place has written there, and the old one still runs.
    await fresh.write(thread, () => told);
    const life = newWorkerLife();
    adoptWorkerLife(lifeMessage(life));
    try {
      Atomics.store(life, 1, 1);
      await old.write(thread, () => new Uint8Array([2]));
      assertEquals(await fresh.read(thread), [told], "after a write");
      await old.write(thread, () => null);
      assertEquals(await fresh.read(thread), [told], "after a save");
      await old.clear(thread);
      assertEquals(await fresh.read(thread), [told], "after a clear");
    } finally {
      forgetWorkerLife();
    }
    assertEquals(filesIn(folder), [`${thread}${JOURNAL_SUFFIX}`]);
  });
});
