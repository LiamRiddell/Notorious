import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import { adoptWorkerLife, forgetWorkerLife, lifeMessage, newWorkerLife } from "@notorious/protocol";
import {
  BoardJournal,
  decodeRecords,
  encodeRecord,
  newId,
  RECORD_HEADER,
  VaultService,
  wholeLength,
} from "../module.ts";
import { newBoard } from "./projectKit.ts";

/**
 * A journal folder in a temporary folder, removed after `run`.
 */
async function withFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-torn-" });
  try {
    await run(join(root, "journal"));
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Leaves a board's journal as a crash or a full disk in the middle of an append leaves it: one
 * whole record, then the first `kept` bytes of a second.
 */
async function tearJournal(
  journal: BoardJournal,
  board: string,
  kept: number,
): Promise<void> {
  assertEquals(await journal.append(board, new Uint8Array([1, 1, 1])), true);
  const torn = encodeRecord(new Uint8Array([2, 2, 2, 2])).subarray(0, kept);
  await Deno.writeFile(journal.pathOf(board), torn, { append: true });
}

Deno.test("journal torn tail: wholeLength is where the whole records end, and 0 for garbage", () => {
  const first = encodeRecord(new Uint8Array([1, 2, 3]));
  const second = encodeRecord(new Uint8Array([4]));
  const both = new Uint8Array([...first, ...second]);
  assertEquals(wholeLength(new Uint8Array(0)), 0);
  assertEquals(wholeLength(both), both.byteLength);
  assertEquals(wholeLength(both.subarray(0, both.byteLength - 1)), first.byteLength);
  assertEquals(wholeLength(both.subarray(0, first.byteLength + 3)), first.byteLength);
  assertEquals(wholeLength(new Uint8Array(RECORD_HEADER).fill(255)), 0);
  const damaged = both.slice();
  damaged[RECORD_HEADER] = 9;
  assertEquals(wholeLength(damaged), 0, "a record whose checksum fails ends the whole part");
});

Deno.test("journal torn tail: a batch appended after a crash in the middle of a record is read back", async () => {
  for (const kept of [1, RECORD_HEADER - 1, RECORD_HEADER, RECORD_HEADER + 2]) {
    await withFolder(async (folder) => {
      const board = newId();
      await tearJournal(new BoardJournal(folder), board, kept);
      // The app starts again with the cut-off record still on the disk.
      const restarted = new BoardJournal(folder);
      assertEquals(await restarted.append(board, new Uint8Array([3, 3])), true);
      assertEquals(
        (await restarted.read(board)).map((record) => [...record]),
        [[1, 1, 1], [3, 3]],
        `a record cut off after ${kept} bytes must not hide the batch kept after it`,
      );
    });
  }
});

Deno.test("journal torn tail: only a cut-off tail is dropped, never a whole record before it", async () => {
  await withFolder(async (folder) => {
    const board = newId();
    const journal = new BoardJournal(folder);
    for (let at = 0; at < 5; at++) await journal.append(board, new Uint8Array([at]));
    const before = await Deno.readFile(journal.pathOf(board));
    const restarted = new BoardJournal(folder);
    await restarted.append(board, new Uint8Array([9]));
    const after = await Deno.readFile(restarted.pathOf(board));
    assertEquals(after.subarray(0, before.byteLength), before, "the whole records are untouched");
    assertEquals(decodeRecords(after).length, 6);
  });
});

Deno.test("journal torn tail: a full disk that takes half a record leaves the next batch readable", async () => {
  await withFolder(async (folder) => {
    const board = newId();
    let full = false;
    // A disk that fills up puts down part of the bytes and then refuses the rest.
    const journal = new BoardJournal(folder, async (path, bytes) => {
      if (!full) return await Deno.writeFile(path, bytes, { append: true, create: true });
      await Deno.writeFile(path, bytes.subarray(0, RECORD_HEADER + 1), { append: true });
      throw new Error("There is not enough space on the disk. (os error 112)");
    });
    assertEquals(await journal.append(board, new Uint8Array([1])), true);
    full = true;
    assertEquals(await journal.append(board, new Uint8Array([2, 2, 2])), false);
    assert(journal.problem !== null, "the vault's health says the journal is not protecting");
    full = false;
    assertEquals(await journal.append(board, new Uint8Array([3])), true);
    assertEquals(journal.problem, null);
    assertEquals((await journal.read(board)).map((record) => [...record]), [[1], [3]]);
  });
});

Deno.test("journal torn tail: a disk that is full at every append keeps the records it did write", async () => {
  await withFolder(async (folder) => {
    const board = newId();
    let room = 3;
    const journal = new BoardJournal(folder, async (path, bytes) => {
      if (room > 0) {
        room -= 1;
        return await Deno.writeFile(path, bytes, { append: true, create: true });
      }
      await Deno.writeFile(path, bytes.subarray(0, 5), { append: true, create: true });
      throw new Error("No space left on device (os error 28)");
    });
    const answers: boolean[] = [];
    for (let at = 0; at < 6; at++) answers.push(await journal.append(board, new Uint8Array([at])));
    assertEquals(answers, [true, true, true, false, false, false]);
    assertEquals((await journal.read(board)).map((record) => record[0]), [0, 1, 2]);
    room = 10;
    assertEquals(await journal.append(board, new Uint8Array([6])), true);
    assertEquals((await journal.read(board)).map((record) => record[0]), [0, 1, 2, 6]);
  });
});

Deno.test("journal torn tail: hostile: a journal that is only garbage is replaced, and the batch is kept", async () => {
  await withFolder(async (folder) => {
    const board = newId();
    const journal = new BoardJournal(folder);
    await Deno.mkdir(folder, { recursive: true });
    await Deno.writeFile(journal.pathOf(board), new Uint8Array(40).fill(0xee));
    assertEquals(await journal.append(board, new Uint8Array([7])), true);
    assertEquals((await journal.read(board)).map((record) => [...record]), [[7]]);
  });
});

Deno.test("journal torn tail: a journal that cannot be cleaned refuses the batch honestly", async () => {
  await withFolder(async (folder) => {
    const board = newId();
    const journal = new BoardJournal(folder);
    await Deno.mkdir(folder, { recursive: true });
    // A folder where the journal file should be: it cannot be read or truncated as a file.
    await Deno.mkdir(journal.pathOf(board));
    assertEquals(await journal.append(board, new Uint8Array([1])), false);
    assert(journal.problem !== null);
  });
});

Deno.test("journal torn tail: a worker asked to stop cuts nothing off what its replacement wrote (#4342)", async () => {
  await withFolder(async (folder) => {
    const board = newId();
    await tearJournal(new BoardJournal(folder), board, RECORD_HEADER + 1);
    const { readFile } = Deno;
    const [read, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const life = newWorkerLife();
    adoptWorkerLife(lifeMessage(life));
    const old = new BoardJournal(folder);
    Deno.readFile = async (path, options) => {
      const bytes = await readFile(path, options);
      read.resolve();
      await goOn.promise;
      return bytes;
    };
    try {
      // The old worker has read the journal and is held up before it cuts the tail off.
      const late = old.append(board, new Uint8Array([3, 3]));
      await read.promise;
      Deno.readFile = readFile;
      // The new one cuts it and writes its own record (slot 1 is the stop flag, and in the running
      // app each worker has one of its own).
      assertEquals(await new BoardJournal(folder).append(board, new Uint8Array([7, 7])), true);
      Atomics.store(life, 1, 1);
      goOn.resolve();
      assertEquals(await late, false, "nothing is told kept by a worker asked to stop");
      // Asked again, with the tail looked at, it adds nothing either.
      assertEquals(await old.append(board, new Uint8Array([4])), false);
    } finally {
      Deno.readFile = readFile;
      forgetWorkerLife();
    }
    const left = (await new BoardJournal(folder).read(board)).map((record) => [...record]);
    assertEquals(left, [[1, 1, 1], [7, 7]]);
  });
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

/**
 * The ids of the blocks a vault holds on a board.
 */
async function blocksOf(vault: VaultService, board: string): Promise<string[]> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  return [...Board.open(document).blockIds()].sort();
}

Deno.test("journal torn tail: two crashes in a row, the second after a cut-off record, lose no acknowledged edit", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-torn-" }));
  const folder = join(root, "vault");
  const journalFolder = join(root, "journal");
  try {
    const setup = await VaultService.start(folder, newId(), true, journalFolder);
    const board = present((await newBoard(setup, "Budget")).board);
    const kept = await noteAt(setup, board, 10);
    const lost = encodeRecord(await noteAt(setup, board, 20));
    await setup.close();
    // The first session was killed in the middle of the second journal write: one whole record
    // and part of another are on the disk.
    const journal = new BoardJournal(journalFolder);
    assertEquals(await journal.append(board, kept), true);
    await Deno.writeFile(journal.pathOf(board), lost.subarray(0, lost.byteLength >> 1), {
      append: true,
    });
    // It starts again; the first note is back, and the person adds a second before any save.
    const second = await VaultService.start(folder, newId(), false, journalFolder);
    try {
      second.append(board, await noteAt(second, board, 30));
      assertEquals(await second.whenKept(board), true, "the second note is acknowledged as kept");
      // Killed again before the save: only the journal holds the first and the second note.
      const third = await VaultService.start(folder, newId(), false, journalFolder);
      try {
        assertEquals(await blocksOf(third, board), ["note10", "note30"]);
      } finally {
        await third.close();
      }
    } finally {
      await second.close();
    }
  } finally {
    await removeWithRetry(root).catch(() => {});
  }
});
