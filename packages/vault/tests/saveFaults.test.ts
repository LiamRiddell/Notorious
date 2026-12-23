/**
 * A board's chunk save meets a failing disk at each step (#3934): no space for the file, a write cut
 * off half way, a file that arrived but was reported as failed, a quit in the middle, a chunk
 * damaged on the disk. Each ends with every edit that was told done still in memory and in the next
 * chunk or in the files, never a gap or a repeat in the chunk numbers, and the same save working once
 * the fault is gone.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { type CrdtDocument, seededRandom } from "@notorious/model";
import { StorageExistsError, StorageFailedError, type VaultStorage } from "@notorious/storage";
import { boardFolder, createBoard, createVault, openBoard, TEMPORARY_SUFFIX } from "../module.ts";
import { ownChunkHeld } from "../src/ownChunkHeld.ts";
import { removeWithRetry } from "#test-kit";

const REPLICA = "01JB8Q00000000000000000AAA";
const FULL = "There is not enough space on the disk. (os error 112)";

/**
 * A disk whose writes the test decides: `plan` answers what the write numbered `call` (from 0, one
 * for each `write` of bytes) does.
 */
type Plan = (call: number) => "ok" | "half" | "nothing";

/**
 * A vault in a temporary folder whose disk follows `plan`, removed after `run`.
 */
async function withDisk(
  plan: { current: Plan },
  run: (storage: VaultStorage, folder: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-save-" }));
  const folder = join(root, "vault");
  let call = 0;
  const write = async (file: Deno.FsFile, bytes: Uint8Array): Promise<number> => {
    const what = plan.current(call++);
    if (what === "ok") return await file.write(bytes);
    if (what === "half") await file.write(bytes.subarray(0, bytes.byteLength >> 1));
    throw new Error(FULL);
  };
  try {
    const made = await createVault(folder, new Date(), null, null, null, { write });
    await run(made.storage, folder);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * What a payload must be for `ownChunkHeld`: every edit of it is in `document`.
 */
function held(document: CrdtDocument): (payload: Uint8Array) => boolean {
  return (payload) => document.includes(payload);
}

/**
 * The numbers of this replica's chunks of a board on the disk, in order.
 */
async function chunkNumbers(folder: string, board: string): Promise<number[]> {
  const changes = join(folder, boardFolder(board), "changes", REPLICA);
  const numbers: number[] = [];
  for await (const entry of Deno.readDir(changes)) {
    assert(!entry.name.endsWith(TEMPORARY_SUFFIX), `a temporary file stayed: ${entry.name}`);
    numbers.push(Number.parseInt(entry.name.slice(0, 6), 10));
  }
  return numbers.sort((left, right) => left - right);
}

/**
 * The ids of the notes a board holds when its files are read again from nothing.
 */
async function notesOnDisk(storage: VaultStorage, board: string): Promise<string[]> {
  const { board: reopened, store } = await openBoard(storage, board, "01JB8Q00000000000000000BBB");
  assertEquals(store.refusal, null);
  return reopened.blockIds().sort();
}

Deno.test("save faults: a save that fails keeps its edits, and the retry writes the next chunk number once", async () => {
  const plan: { current: Plan } = { current: () => "ok" };
  await withDisk(plan, async (storage, folder) => {
    const { id, store, board } = await createBoard(storage, REPLICA);
    for (const how of ["nothing", "half"] as const) {
      board.addBlock({ id: `n-${how}`, kind: "note", x: 0, y: 0, w: 1, h: 1 });
      board.commit();
      plan.current = () => how;
      const refused = await assertRejects(() => store.save(), StorageFailedError);
      assertEquals(refused.problem, "full");
      assert(store.dirty, "the edit is still waiting to be saved");
      assert(store.unsaved() !== null);
      plan.current = () => "ok";
    }
    assertEquals(await store.save() === null, false);
    assertEquals(store.unsaved(), null);
    const numbers = await chunkNumbers(folder, id);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "no gap and no repeat");
    assertEquals((await notesOnDisk(storage, id)).filter((name) => name.startsWith("n-")), [
      "n-half",
      "n-nothing",
    ]);
  });
});

Deno.test("save faults: a disk that fails at random writes loses no edit that a later save carried", async () => {
  const random = seededRandom(3934);
  const plan: { current: Plan } = { current: () => "ok" };
  await withDisk(plan, async (storage, folder) => {
    const { id, store, board } = await createBoard(storage, REPLICA);
    const wanted: string[] = [];
    for (let edit = 0; edit < 40; edit++) {
      const name = `note${edit}`;
      wanted.push(name);
      board.addBlock({ id: name, kind: "note", x: edit, y: 0, w: 1, h: 1 });
      board.commit();
      // Each attempt goes wrong one time in three, whole or half way.
      plan.current = () => {
        const roll = random();
        return roll < 0.17 ? "nothing" : roll < 0.33 ? "half" : "ok";
      };
      for (let attempt = 0; attempt < 30 && store.dirty; attempt++) {
        await store.save().catch((error) => {
          assert(error instanceof StorageFailedError, `${error}`);
        });
      }
      plan.current = () => "ok";
      await store.save();
      assertEquals(store.unsaved(), null);
    }
    const numbers = await chunkNumbers(folder, id);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "no gap and no repeat");
    assertEquals(
      (await notesOnDisk(storage, id)).filter((name) => name.startsWith("note")).sort(),
      [
        ...wanted,
      ].sort(),
    );
  });
});

Deno.test("save faults: edits made while saves fail go out together in the first save that works", async () => {
  const plan: { current: Plan } = { current: () => "ok" };
  await withDisk(plan, async (storage, folder) => {
    const { id, store, board } = await createBoard(storage, REPLICA);
    const before = (await chunkNumbers(folder, id)).length;
    plan.current = () => "nothing";
    for (let edit = 0; edit < 5; edit++) {
      board.addBlock({ id: `w${edit}`, kind: "note", x: edit, y: 0, w: 1, h: 1 });
      board.commit();
      await assertRejects(() => store.save(), StorageFailedError);
    }
    assertEquals((await chunkNumbers(folder, id)).length, before, "nothing was written yet");
    plan.current = () => "ok";
    await store.save();
    assertEquals((await chunkNumbers(folder, id)).length, before + 1, "one chunk holds all five");
    assertEquals((await notesOnDisk(storage, id)).filter((name) => name.startsWith("w")).length, 5);
  });
});

Deno.test("save faults: a quit in the middle of a write leaves a temporary file that the next save and every open pass by", async () => {
  await withDisk({ current: () => "ok" }, async (storage, folder) => {
    const { id, store, board } = await createBoard(storage, REPLICA);
    board.addBlock({ id: "first", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    board.commit();
    await store.save();
    const changes = join(folder, boardFolder(id), "changes", REPLICA);
    const next = (await chunkNumbers(folder, id)).length + 1;
    // The app was quit while the next chunk was being written: half of it under a temporary name.
    const half = new Uint8Array(200).fill(7);
    await Deno.writeFile(
      join(changes, `${String(next).padStart(6, "0")}.chg.abcdef123456.part`),
      half,
    );
    board.addBlock({ id: "second", kind: "note", x: 1, y: 0, w: 1, h: 1 });
    board.commit();
    const path = await store.save();
    assertEquals(path?.endsWith(`${String(next).padStart(6, "0")}.chg`), true);
    assertEquals((await notesOnDisk(storage, id)).filter((name) => /^(first|second)$/.test(name)), [
      "first",
      "second",
    ]);
  });
});

/**
 * A vault storage that places each file and then reports that it failed, as a network folder does
 * when the answer is lost after the file arrived.
 */
function ghosting(storage: VaultStorage, times: { remaining: number }): VaultStorage {
  return {
    list: (folder) => storage.list(folder),
    read: (path) => storage.read(path),
    remove: (path) => storage.remove(path),
    create: async (path, data) => {
      await storage.create(path, data);
      if (path.includes("/changes/") && times.remaining > 0) {
        times.remaining -= 1;
        throw new StorageFailedError("failed", path, { cause: new Error("the answer was lost") });
      }
    },
  };
}

Deno.test("save faults: a chunk that arrived but was reported as failed is not written again over itself", async () => {
  await withDisk({ current: () => "ok" }, async (real, folder) => {
    const times = { remaining: 0 };
    const storage = ghosting(real, times);
    const { id, store, board } = await createBoard(storage, REPLICA);
    board.addBlock({ id: "kept", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    board.commit();
    times.remaining = 1;
    await assertRejects(() => store.save(), StorageFailedError);
    board.addBlock({ id: "after", kind: "note", x: 1, y: 0, w: 1, h: 1 });
    board.commit();
    // The retry must not be stuck on a chunk that is already there, and must not lose either edit.
    for (let attempt = 0; attempt < 3 && store.dirty; attempt++) await store.save().catch(() => {});
    assertEquals(store.unsaved(), null, "every edit is saved after the retries");
    const numbers = await chunkNumbers(folder, id);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "no gap and no repeat");
    assertEquals((await notesOnDisk(real, id)).filter((name) => /^(kept|after)$/.test(name)), [
      "after",
      "kept",
    ]);
  });
});

Deno.test("save faults: a file under this replica's next number that is not its own save is still refused, and nothing is lost", async () => {
  await withDisk({ current: () => "ok" }, async (storage, folder) => {
    const { id, store, board } = await createBoard(storage, REPLICA);
    board.addBlock({ id: "mine", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    board.commit();
    const changes = join(folder, boardFolder(id), "changes", REPLICA);
    const next = String((await chunkNumbers(folder, id)).length + 1).padStart(6, "0");
    // Something else holds the number: bytes that are no chunk, then a whole chunk of other edits.
    await Deno.writeFile(join(changes, `${next}.chg`), new Uint8Array(64).fill(9));
    await assertRejects(() => store.save(), StorageExistsError);
    assert(store.dirty, "the edit waits, unsaved, for the person to be told");
    assertEquals(store.unsaved() === null, false);
    const other = await createBoard(storage, "01JB8Q00000000000000000CCC");
    other.board.addBlock({ id: "theirs", kind: "note", x: 5, y: 5, w: 1, h: 1 });
    other.board.commit();
    await other.store.save();
    const foreign = await Deno.readFile(
      join(folder, boardFolder(other.id), "changes", "01JB8Q00000000000000000CCC", "000002.chg"),
    );
    // Not this replica's name and number: it does not read as the chunk the number waits for.
    await Deno.writeFile(join(changes, `${next}.chg`), foreign);
    await assertRejects(() => store.save(), StorageExistsError);
    assert(store.dirty);
    await Deno.remove(join(changes, `${next}.chg`));
    await store.save();
    assertEquals(store.unsaved(), null);
    assertEquals((await notesOnDisk(storage, id)).includes("mine"), true);
  });
});

Deno.test("save faults: several chunks reported as failed in a row are each passed over once, with no gap kept", async () => {
  await withDisk({ current: () => "ok" }, async (real, folder) => {
    const times = { remaining: 0 };
    const storage = ghosting(real, times);
    const { id, store, board } = await createBoard(storage, REPLICA);
    const wanted: string[] = [];
    for (let edit = 0; edit < 4; edit++) {
      board.addBlock({ id: `g${edit}`, kind: "note", x: edit, y: 0, w: 1, h: 1 });
      board.commit();
      wanted.push(`g${edit}`);
      times.remaining = 1;
      await assertRejects(() => store.save(), StorageFailedError);
    }
    await store.save();
    assertEquals(store.unsaved(), null);
    const numbers = await chunkNumbers(folder, id);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "no gap and no repeat");
    assertEquals((await notesOnDisk(real, id)).filter((name) => name.startsWith("g")), wanted);
  });
});

Deno.test("save faults: a chunk reported as failed and then the app quit is read back with every edit", async () => {
  await withDisk({ current: () => "ok" }, async (real, folder) => {
    const times = { remaining: 0 };
    const { id, store, board } = await createBoard(ghosting(real, times), REPLICA);
    times.remaining = 1;
    board.addBlock({ id: "ghost", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    board.commit();
    await assertRejects(() => store.save(), StorageFailedError);
    // The app is quit here. The file the disk kept is a whole chunk, so the next open has the edit.
    assertEquals((await notesOnDisk(real, id)).includes("ghost"), true);
    const again = await openBoard(real, id, REPLICA);
    again.board.addBlock({ id: "later", kind: "note", x: 1, y: 0, w: 1, h: 1 });
    again.board.commit();
    await again.store.save();
    const numbers = await chunkNumbers(folder, id);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "the next number follows the file kept");
  });
});

Deno.test("save faults: ownChunkHeld answers true only for a whole chunk of its own that the document holds", async () => {
  await withDisk({ current: () => "ok" }, async (storage, folder) => {
    const { id, store, board } = await createBoard(storage, REPLICA);
    board.addBlock({ id: "held", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    board.commit();
    const path = await store.save();
    assert(path !== null);
    const number = (await chunkNumbers(folder, id)).length;
    const expected = { replica: REPLICA, number };
    assertEquals(await ownChunkHeld(storage, held(store.document), path, expected), true);
    // A file that is not there, a number it does not belong to and another replica's name.
    const missing = path.replace(/\d{6}\.chg$/, "000099.chg");
    assertEquals(await ownChunkHeld(storage, held(store.document), missing, expected), false);
    assertEquals(
      await ownChunkHeld(storage, held(store.document), path, {
        replica: REPLICA,
        number: number + 1,
      }),
      false,
    );
    assertEquals(
      await ownChunkHeld(storage, held(store.document), path, {
        replica: "01JB8Q00000000000000000CCC",
        number,
      }),
      false,
    );
    // A document that lacks what the chunk holds is not the one that wrote it.
    const stranger = await createBoard(storage, "01JB8Q00000000000000000DDD");
    assertEquals(await ownChunkHeld(storage, held(stranger.store.document), path, expected), false);
  });
});
