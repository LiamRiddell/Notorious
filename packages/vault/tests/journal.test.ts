import { newBoard } from "./projectKit.ts";
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import {
  BoardJournal,
  checksum,
  decodeRecords,
  encodeRecord,
  JOURNAL_FULL,
  JOURNAL_SUFFIX,
  MAX_JOURNAL_BYTES,
  newId,
  RECORD_HEADER,
  SAVE_DELAY_MS,
  VaultService,
} from "../module.ts";

Deno.test("journal: records read back whole, in order", () => {
  const first = new Uint8Array([1, 2, 3]);
  const second = new Uint8Array([4, 5]);
  const bytes = new Uint8Array([...encodeRecord(first), ...encodeRecord(second)]);
  assertEquals(decodeRecords(bytes), [first, second]);
  assertEquals(decodeRecords(new Uint8Array(0)), []);
  assertEquals(checksum(new Uint8Array(0)), 0x811c9dc5);
});

Deno.test("journal: a record cut off halfway or damaged ends the reading, keeping those before", () => {
  const good = encodeRecord(new Uint8Array([7, 7, 7]));
  const cut = encodeRecord(new Uint8Array([9, 9, 9, 9])).subarray(0, RECORD_HEADER + 2);
  assertEquals(decodeRecords(new Uint8Array([...good, ...cut])), [new Uint8Array([7, 7, 7])]);
  const damaged = encodeRecord(new Uint8Array([5, 5]));
  damaged[RECORD_HEADER] = 6;
  assertEquals(decodeRecords(new Uint8Array([...good, ...damaged, ...good])).length, 1);
  // A header claiming more than the file holds is a cut record, not a crash.
  const huge = new Uint8Array(RECORD_HEADER);
  new DataView(huge.buffer).setUint32(0, 0xffffffff, true);
  assertEquals(decodeRecords(huge), []);
});

Deno.test("journal: a journal is named only by a board's vault id", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(folder);
    for (const name of ["../escape", "..\\escape", "", "a/b", ...PROTOTYPE_WORDS]) {
      assertThrows(() => journal.pathOf(name), Error, "vault id");
    }
    const board = newId();
    assertEquals(journal.pathOf(board), join(folder, `${board}${JOURNAL_SUFFIX}`));
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("journal: appends in order, clears, and prunes boards no longer in the vault", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(folder);
    const [kept, removed] = [newId(), newId()];
    await Promise.all([1, 2, 3].map((value) => journal.append(kept, new Uint8Array([value]))));
    await journal.append(removed, new Uint8Array([9]));
    assertEquals((await journal.read(kept)).map((record) => record[0]), [1, 2, 3]);
    await Deno.writeTextFile(join(folder, "stray.txt"), "not a journal");
    await Deno.mkdir(join(folder, "a folder"));
    await journal.prune(new Set([kept]));
    const names = [...Deno.readDirSync(folder)].map((entry) => entry.name).sort();
    assertEquals(names, [`${kept}${JOURNAL_SUFFIX}`, "a folder"].sort());
    await journal.clear(kept);
    assertEquals(await journal.read(kept), []);
    await journal.clear(kept);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("journal: a write that fails is remembered, not thrown", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    // A file where the folder should be makes every append fail, as a full disk would.
    const blocked = join(root, "journal");
    await Deno.writeTextFile(blocked, "in the way");
    const journal = new BoardJournal(blocked);
    await journal.append(newId(), new Uint8Array([1]));
    assert(journal.problem !== null);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("journal: a file where its folder should be is no journal, so an append says it failed (#4524)", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  const { readFile, remove } = Deno;
  // As Linux and macOS answer it, on every system these tests run on.
  const notThere = () => Promise.reject(new Deno.errors.NotADirectory("os error 20"));
  try {
    const blocked = join(root, "journal");
    await Deno.writeTextFile(blocked, "in the way");
    const journal = new BoardJournal(blocked);
    const board = newId();
    Deno.readFile = notThere;
    const read = await journal.tryRead(board);
    assertEquals(read, { records: [], unread: null });
    journal.gaps.opened(board, read, []);
    assertEquals(await journal.append(board, new Uint8Array([1])), false);
    const problem = journal.problem;
    assert(problem !== null);
    // Emptying a journal that is not there is done already, and proves no write, so the reason stays.
    Deno.remove = notThere;
    await journal.clear(board);
    assertEquals(journal.problem, problem);
  } finally {
    Object.assign(Deno, { readFile, remove });
    await removeWithRetry(root);
  }
});

/**
 * A change adding a note at `x`, as the board worker sends one.
 */
async function noteAt(vault: VaultService, board: string, x: number): Promise<Uint8Array> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id: `note${x}`, kind: "note", x, y: 0, w: 200, h: 100 });
  edited.commit();
  return document.exportSince(before);
}

Deno.test("journal: a crash before the save loses nothing; the next open reads the journal back", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-crash-" }));
  const folder = join(root, "vault");
  const journalFolder = join(root, "journal");
  try {
    const first = await VaultService.start(folder, newId(), true, journalFolder);
    const board = present((await newBoard(first, "Budget")).board);
    await first.loadBoard(board);
    first.append(board, await noteAt(first, board, 10));
    first.append(board, await noteAt(first, board, 20));
    // The process ends here: no flush, no close. Only the journal has the two notes.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await VaultService.start(folder, newId(), false, journalFolder);
    try {
      const document = CrdtDocument.create();
      document.import(await second.loadBoard(board));
      const reopened = Board.open(document);
      assert(reopened.hasBlock("note10") && reopened.hasBlock("note20"));
      // Once saved as a chunk, the journal is cleared.
      await second.flush(board);
      assertEquals(await new BoardJournal(journalFolder).read(board), []);
    } finally {
      await second.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("journal: garbage and an older journal are read back harmlessly", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-crash-" }));
  const folder = join(root, "vault");
  const journalFolder = join(root, "journal");
  try {
    const vault = await VaultService.start(folder, newId(), true, journalFolder);
    const board = present((await newBoard(vault, "Budget")).board);
    await vault.loadBoard(board);
    const old = await noteAt(vault, board, 30);
    vault.append(board, old);
    await vault.flush(board);
    await vault.close();
    // A journal holding a batch already saved, then one that is not a Loro update at all.
    const journal = new BoardJournal(journalFolder);
    await journal.append(board, old);
    await journal.append(board, new Uint8Array([1, 2, 3, 4]));
    const again = await VaultService.start(folder, newId(), false, journalFolder);
    try {
      const document = CrdtDocument.create();
      document.import(await again.loadBoard(board));
      assertEquals([...Board.open(document).blocks().keys()], ["note30"]);
    } finally {
      await again.close();
    }
    await assertRejects(() => VaultService.start(folder, "bad", false, journalFolder));
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("journal: loads asked for at once share one store, so two saves never take one chunk", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-crash-" }));
  const folder = join(root, "vault");
  const journalFolder = join(root, "journal");
  try {
    const first = await VaultService.start(folder, newId(), true, journalFolder);
    const board = present((await newBoard(first, "Budget")).board);
    await first.loadBoard(board);
    first.append(board, await noteAt(first, board, 40));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // A new worker after a crash: five writers reconnect and load the board at once, while
    // its journal holds a batch to read back and save.
    const second = await VaultService.start(folder, newId(), false, journalFolder);
    try {
      await Promise.all(Array.from({ length: 5 }, () => second.loadBoard(board)));
      second.append(board, await noteAt(second, board, 50));
      // Past the half-second save, when a second store's save would already have taken the
      // chunk number the board's own store writes next.
      await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS + 200));
      await second.flush(board);
      assertEquals(second.health().saveProblem, null);
    } finally {
      await second.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("journal: a journal that cannot be written shows in the vault's health until it can (#480)", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-journal-health-" }));
  const folder = join(root, "vault");
  // A file where the journal folder should be refuses every write, as a full disk would.
  const journalFolder = join(root, "journal");
  await Deno.writeTextFile(journalFolder, "in the way");
  const vault = await VaultService.start(folder, newId(), true, journalFolder);
  try {
    const board = present((await newBoard(vault, "Budget")).board);
    await vault.loadBoard(board);
    assertEquals(vault.health().saveProblem, null);
    vault.append(board, await noteAt(vault, board, 10));
    // The chunk still saves; the journal's failure is what the health reports.
    await vault.flush(board);
    const problem = vault.health().saveProblem;
    assert(problem?.startsWith("the crash journal could not be written"), String(problem));
    // Once the journal can be written again, the next append clears it.
    await Deno.remove(journalFolder);
    vault.append(board, await noteAt(vault, board, 20));
    await vault.flush(board);
    assertEquals(vault.health().saveProblem, null);
  } finally {
    await vault.close().catch(() => {});
    await removeWithRetry(root);
  }
});

Deno.test("journal: a batch appended while a clear is waiting is not deleted by it (#1120)", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(folder);
    const board = newId();
    await journal.append(board, new Uint8Array([1]));
    // The save finished and asked for the clear; a batch arrives before the removal runs, on a
    // disk slow to remove files.
    const remove = Deno.remove;
    Deno.remove = async (path: string | URL, options?: Deno.RemoveOptions) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      await remove(path, options);
    };
    try {
      const cleared = journal.clear(board);
      const late = journal.append(board, new Uint8Array([2]));
      await Promise.all([cleared, late]);
    } finally {
      Deno.remove = remove;
    }
    // A crash here reads the journal straight away: the late batch is there, the saved one is not.
    assertEquals((await journal.read(board)).map((record) => record[0]), [2]);
    assertEquals(journal.problem, null);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("journal: a clear while appends are in flight keeps every later batch, in order (#1120)", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(folder);
    const board = newId();
    void journal.append(board, new Uint8Array([1]));
    const cleared = journal.clear(board);
    const later = [2, 3, 4].map((value) => journal.append(board, new Uint8Array([value])));
    await Promise.all([cleared, ...later]);
    assertEquals((await journal.read(board)).map((record) => record[0]), [2, 3, 4]);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("journal: a clear that cannot remove the file is remembered, never thrown (#1120)", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(folder);
    const board = newId();
    // A folder holding a file where the journal file belongs cannot be removed as a file.
    const stuck = join(folder, `${board}${JOURNAL_SUFFIX}`);
    await Deno.mkdir(stuck);
    await Deno.writeTextFile(join(stuck, "x"), "x");
    await journal.clear(board);
    assert(journal.problem !== null);
    // A board with no journal clears without a word.
    const quiet = new BoardJournal(folder);
    await quiet.clear(newId());
    assertEquals(quiet.problem, null);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("journal: a clear after a failed append still runs and later appends work (#1120)", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const blocked = join(root, "journal");
    await Deno.writeTextFile(blocked, "in the way");
    const journal = new BoardJournal(blocked);
    const board = newId();
    await journal.append(board, new Uint8Array([1]));
    assert(journal.problem !== null);
    await journal.clear(board);
    await Deno.remove(blocked);
    await journal.append(board, new Uint8Array([2]));
    assertEquals(journal.problem, null);
    assertEquals((await journal.read(board)).map((record) => record[0]), [2]);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("journal: the cap is exact, and past it the journal says it is full until a save clears it (#1122)", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(folder);
    const board = newId();
    // Exactly the cap fits.
    await journal.append(board, new Uint8Array(MAX_JOURNAL_BYTES - RECORD_HEADER));
    assertEquals(journal.problem, null);
    // One byte more is refused, and the refusal shows rather than going silent.
    await journal.append(board, new Uint8Array([1]));
    assertEquals(journal.problem, JOURNAL_FULL);
    // A successful write for another board does not hide it.
    await journal.append(newId(), new Uint8Array([1]));
    assertEquals(journal.problem, JOURNAL_FULL);
    assertEquals((await Deno.stat(journal.pathOf(board))).size, MAX_JOURNAL_BYTES);
    // A save that goes through clears the journal and lifts the cap.
    await journal.clear(board);
    assertEquals(journal.problem, null);
    await journal.append(board, new Uint8Array([2]));
    assertEquals(journal.problem, null);
    assertEquals((await journal.read(board)).map((record) => record[0]), [2]);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("journal: bytes of a failed write do not count toward the cap (#1122)", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const blocked = join(root, "journal");
    await Deno.writeTextFile(blocked, "in the way");
    const journal = new BoardJournal(blocked);
    const board = newId();
    const forty = new Uint8Array(40 * 1024 * 1024);
    await journal.append(board, forty);
    assert(journal.problem !== null);
    await Deno.remove(blocked);
    // Forty failed, forty written: were the failed ones counted, this would be refused.
    await journal.append(board, forty);
    assertEquals(journal.problem, null);
    assertEquals((await Deno.stat(journal.pathOf(board))).size, forty.byteLength + RECORD_HEADER);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("journal: an append answers whether its record reached the file (ADR-0317)", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(join(root, "journal"));
    assertEquals(await journal.append(newId(), new Uint8Array([1])), true);
    // A file where the folder should be makes the write fail, as a full disk would.
    const blocked = new BoardJournal(join(root, "blocked"));
    await Deno.writeTextFile(join(root, "blocked"), "in the way");
    assertEquals(await blocked.append(newId(), new Uint8Array([1])), false);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("journal: batches that arrive before a write starts go out together, in order, each answered", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(folder);
    const board = newId();
    let writes = 0;
    const write = Deno.writeFile;
    Deno.writeFile = (...args: Parameters<typeof Deno.writeFile>) => {
      writes += 1;
      return write(...args);
    };
    try {
      const answers = await Promise.all(
        Array.from({ length: 50 }, (_, index) => journal.append(board, new Uint8Array([index]))),
      );
      assertEquals(answers, Array.from({ length: 50 }, () => true));
    } finally {
      Deno.writeFile = write;
    }
    // All fifty came before the first write began, so one file append holds them.
    assertEquals(writes, 1);
    const read = (await journal.read(board)).map((record) => record[0]);
    assertEquals(read, Array.from({ length: 50 }, (_, index) => index));
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("journal: edge: a clear while a group waits removes that group, and a batch after it stays", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const journal = new BoardJournal(folder);
    const board = newId();
    const first = journal.append(board, new Uint8Array([1]));
    const waiting = journal.append(board, new Uint8Array([2]));
    const cleared = journal.clear(board);
    const after = journal.append(board, new Uint8Array([3]));
    assertEquals(await Promise.all([first, waiting, after]), [true, true, true]);
    await cleared;
    assertEquals((await journal.read(board)).map((record) => record[0]), [3]);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("journal: a vault says when a batch is kept: in the journal, or at once with none", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-kept-" }));
  try {
    const journalFolder = join(root, "journal");
    const vault = await VaultService.start(join(root, "vault"), newId(), true, journalFolder);
    try {
      const board = present((await newBoard(vault, "Budget")).board);
      await vault.loadBoard(board);
      assertEquals(await vault.whenKept(board), true, "nothing taken in is nothing to wait for");
      assert(vault.append(board, await noteAt(vault, board, 10)));
      assertEquals(await vault.whenKept(board), true);
      // Kept means the record is in the journal file, read back as a fresh worker would.
      assertEquals((await new BoardJournal(journalFolder).read(board)).length, 1);
    } finally {
      await vault.close();
    }
    const plain = await VaultService.start(join(root, "plain"), newId(), true);
    try {
      const board = present((await newBoard(plain, "Budget")).board);
      await plain.loadBoard(board);
      plain.append(board, await noteAt(plain, board, 10));
      assertEquals(await plain.whenKept(board), true, "with no journal, memory is all there is");
    } finally {
      await plain.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("journal: adversarial: a full disk keeps no batch, so only a save can (ADR-0317)", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-kept-" }));
  const journalFolder = join(root, "journal");
  await Deno.writeTextFile(journalFolder, "in the way");
  const vault = await VaultService.start(join(root, "vault"), newId(), true, journalFolder);
  try {
    const board = present((await newBoard(vault, "Budget")).board);
    await vault.loadBoard(board);
    vault.append(board, await noteAt(vault, board, 10));
    assertEquals(await vault.whenKept(board), false);
  } finally {
    await vault.close().catch(() => {});
    await removeWithRetry(root);
  }
});

Deno.test("journal: adversarial: a journal folder removed while open is made again", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-journal-" });
  try {
    const folder = join(root, "journal");
    const journal = new BoardJournal(folder);
    const board = newId();
    assertEquals(await journal.append(board, new Uint8Array([1])), true);
    await removeWithRetry(folder);
    // The write after the folder went fails honestly; the one after it makes the folder again.
    assertEquals(await journal.append(board, new Uint8Array([2])), false);
    assertEquals(await journal.append(board, new Uint8Array([3])), true);
    assertEquals((await journal.read(board)).map((record) => record[0]), [3]);
  } finally {
    await removeWithRetry(root);
  }
});
