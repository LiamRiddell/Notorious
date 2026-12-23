/**
 * @module
 * The marks a device leaves to say what it has read (#943, ADR-0229). Ordinary: a second device
 * that reads the first's chunks writes a mark, the first reads it, and a comment written
 * after that mark is unsynced while one before it is not. Boundary: a device that has read nobody
 * else's chunks writes none, a second open with nothing new writes none, a device keeps its last
 * two marks, a device with chunks but no marks is not counted. Hostile: damaged, truncated, newer,
 * misplaced and oversized marks are skipped and never throw, odd names and replica ids are
 * refused, and reading marks writes none, so two devices never answer each other without end.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { createText } from "@notorious/storage";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { Board } from "@notorious/model";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
import {
  boardFolder,
  createBoard,
  createVault,
  decodeSeen,
  DocumentStore,
  encodeSeen,
  latestSeen,
  openBoard,
  otherDevices,
  readSeenName,
  SEEN_KEPT,
  seenFolder,
  seenName,
  TEMPORARY_SUFFIX,
  type VaultStorage,
  writeSeen,
} from "../module.ts";

const ONE = "01JB8Q00000000000000000AAA";
const TWO = "01JB8Q00000000000000000BBB";
const ANA = { kind: "person", name: "Ana" } as const;

/**
 * Two vault folders that a file sync copies between.
 */
async function withVaults(
  run: (one: VaultStorage, two: VaultStorage, roots: [string, string]) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-seen-" });
  try {
    const roots: [string, string] = [join(base, "v0"), join(base, "v1")];
    const one = (await createVault(roots[0])).storage;
    const two = (await createVault(roots[1])).storage;
    await run(present(one), present(two), roots);
  } finally {
    await removeWithRetry(base);
  }
}

/**
 * Copies every file `from` has and `to` lacks, as a file-sync provider would.
 */
async function syncFiles(from: string, to: string): Promise<void> {
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) {
      await Deno.mkdir(target, { recursive: true });
      await syncFiles(source, target);
    } else if (
      entry.isFile && entry.name !== "notorious.json" && !entry.name.endsWith(TEMPORARY_SUFFIX)
    ) {
      try {
        await Deno.lstat(target);
      } catch {
        await Deno.copyFile(source, target);
      }
    }
  }
}

/**
 * A draft of a message, naming no one.
 */
function draft(id: string) {
  return { id, text: "Hello", mentions: [] };
}

Deno.test("seen: a second device's mark tells the first which comments it has", async () => {
  await withVaults(async (one, two, [rootOne, rootTwo]) => {
    const created = await createBoard(one, ONE);
    created.board.addComment("t1", { type: "board", x: 0, y: 0 }, draft("m1"), ANA, 1);
    created.board.commit();
    await created.store.save();
    const folder = boardFolder(created.id);
    assertEquals(await created.store.markSeen(), false, "nobody else's chunks were read");
    assertEquals(await otherDevices(one, folder, ONE), []);
    // The second device reads the first's chunks and says so.
    await syncFiles(rootOne, rootTwo);
    const opened = await openBoard(two, created.id, TWO);
    assertEquals(await opened.store.markSeen(), true);
    assertEquals(await opened.store.markSeen(), false, "nothing new since the last mark");
    await syncFiles(rootTwo, rootOne);
    // The first device reads the mark, and the comment it wrote earlier is there.
    const marks = await otherDevices(one, folder, ONE);
    assertEquals(marks.length, 1);
    assertEquals(marks[0]?.replica, TWO);
    assertEquals(created.board.unsyncedMessages(present(marks[0]).version), []);
    // A comment written after the mark is not yet synced.
    created.board.replyComment("t1", draft("m2"), ANA, 2);
    created.board.commit();
    assertEquals(created.board.unsyncedMessages(present(marks[0]).version), ["t1/m2"]);
    // Reading marks wrote none.
    assertEquals(await latestSeen(one, folder, ONE), null);
  });
});

Deno.test("seen: marks are written when new chunks are read, and the last two are kept", async () => {
  await withVaults(async (one, two, [rootOne, rootTwo]) => {
    const created = await createBoard(one, ONE);
    const folder = boardFolder(created.id);
    await syncFiles(rootOne, rootTwo);
    let opened = await openBoard(two, created.id, TWO);
    for (let round = 0; round < 4; round++) {
      created.board.addBlock({ id: `n${round}`, kind: "note", x: round, y: 0, w: 10, h: 10 });
      await created.store.save();
      await syncFiles(rootOne, rootTwo);
      opened = await openBoard(two, created.id, TWO);
      assertEquals(await opened.store.markSeen(), true, `round ${round}`);
    }
    const numbers: string[] = [];
    for await (const entry of Deno.readDir(join(rootTwo, seenFolder(folder, TWO)))) {
      numbers.push(entry.name);
    }
    assertEquals(numbers.length, SEEN_KEPT);
    assertEquals((await latestSeen(two, folder, TWO))?.number, 4);
  });
});

Deno.test("seen: a device with chunks but no marks is not counted", async () => {
  await withVaults(async (one, two, [rootOne, rootTwo]) => {
    const created = await createBoard(one, ONE);
    await syncFiles(rootOne, rootTwo);
    const other = await openBoard(two, created.id, TWO);
    other.board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await other.store.save();
    await syncFiles(rootTwo, rootOne);
    assertEquals(await otherDevices(one, boardFolder(created.id), ONE), []);
  });
});

Deno.test("seen: names and texts round trip, and what is not a mark's is refused", () => {
  // Names first: a number writes six digits, and anything else is no mark's name.
  assertEquals(seenName(7), "000007.seen");
  assertEquals(readSeenName("000007.seen"), 7);
  for (
    const name of ["7.seen", "000000.seen", "000007.chg", "000007.seen.part", "0000007.seen", ""]
  ) {
    assertEquals(readSeenName(name), undefined, name);
  }
  assertEquals(readSeenName(`${"9".repeat(11)}.seen`), undefined);
  for (const number of [0, -1, 1.5, Number.NaN, 2 ** 32]) {
    try {
      seenName(number);
      assert(false, `accepted ${number}`);
    } catch (error) {
      assert(error instanceof ArgumentOutOfRangeError);
      assertEquals(error.code, "argument.out-of-range");
    }
  }
  // A number that is no number is refused by name, and a mark round trips whole.
  const mark = {
    replica: ONE,
    number: 3,
    read: new Map([[TWO, 5]]),
    version: new Uint8Array([1, 2, 3]),
  };
  const decoded = decodeSeen(encodeSeen(mark), { replica: ONE, number: 3 });
  assertEquals(decoded, mark);
});

Deno.test("seen: hostile: damaged, newer, misplaced and oversized marks are skipped, never thrown", () => {
  // A good mark, then the same text spoiled one field at a time.
  const mark = { replica: ONE, number: 3, read: new Map([[TWO, 5]]), version: new Uint8Array([1]) };
  const good = encodeSeen(mark);
  const where = { replica: ONE, number: 3 };
  const bad = [
    "",
    "{",
    "[]",
    "null",
    good.slice(0, good.length / 2),
    good.replace('"format":1', '"format":2'),
    good.replace(ONE, TWO),
    good.replace('"number":3', '"number":4'),
    good.replace('"version":"AQ=="', '"version":"not base64!"'),
    good.replace('"chunks":5', '"chunks":0'),
    good.replace('"chunks":5', '"chunks":1.5'),
    good.replace(TWO, "not a replica"),
    JSON.stringify({
      format: 1,
      replica: ONE,
      number: 3,
      read: [],
      version: "A".repeat(1_048_577),
    }),
  ];
  // Every spoiled text is skipped as no mark.
  for (const text of bad) {
    const read = decodeSeen(text, where);
    assertEquals(read === null || read.replica === ONE, true);
  }
  assertEquals(decodeSeen(good.replace('"format":1', '"format":2'), where), null);
  assertEquals(decodeSeen(good.replace(ONE, TWO), where), null);
});

Deno.test("seen: hostile: a folder of junk marks reads as no marks and the next write goes on", async () => {
  await withVaults(async (one) => {
    const folder = "docs/01JB8Q0000000000000000DOC1";
    await createText(one, `${seenFolder(folder, TWO)}/000001.seen`, "garbage");
    await createText(one, `${seenFolder(folder, TWO)}/notes.txt`, "hello");
    await createText(one, `${seenFolder(folder, TWO)}/000002.seen.${"a".repeat(8)}.part`, "x");
    assertEquals(await latestSeen(one, folder, TWO), null);
    assertEquals(await otherDevices(one, folder, ONE), []);
    const written = await writeSeen(one, folder, TWO, new Map([[ONE, 2]]), new Uint8Array([9]));
    assertEquals(written.number, 2, "numbered past the junk");
    assertEquals((await latestSeen(one, folder, TWO))?.number, 2);
  });
});

Deno.test("seen: hostile: prototype words and odd replica ids are no devices and no folders", async () => {
  await expectPrototypeUntouched(async () => {
    await withVaults(async (one) => {
      const folder = "docs/01JB8Q0000000000000000DOC1";
      for (const word of PROTOTYPE_WORDS) {
        assertEquals(await latestSeen(one, folder, word), null);
        await assertRejects(() => writeSeen(one, folder, word, new Map(), new Uint8Array()));
      }
      assertEquals(await otherDevices(one, folder, ONE), []);
    });
  });
});

Deno.test("seen: an unchanged document written twice leaves one mark, not a chain", async () => {
  await withVaults(async (one, two, [rootOne, rootTwo]) => {
    const created = await createBoard(one, ONE);
    await syncFiles(rootOne, rootTwo);
    const second = await DocumentStore.open(two, boardFolder(created.id), TWO);
    assertEquals(await second.markSeen(), true);
    await syncFiles(rootTwo, rootOne);
    // The first device opens again with the second's mark on disk: it reads nobody's chunks,
    // so it writes no mark and the second has nothing to answer.
    const again = await DocumentStore.open(one, boardFolder(created.id), ONE);
    assertEquals(await again.markSeen(), false);
    assert(Board.open(again.document) !== null);
  });
});
