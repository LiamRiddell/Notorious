import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import {
  boardFolder,
  compactDocument,
  createBoard,
  createVault,
  type DeviceIdentity,
  openBoard,
  openVault,
  supersededHere,
  trustOf,
  type VaultStorage,
} from "../module.ts";
import {
  at,
  DAY,
  filesIn,
  HOUR,
  noteAt,
  REPLICA_A,
  REPLICA_C,
  START,
  syncFolder,
} from "./historyKit.ts";

/**
 * A device away past the retention and the grace gets its edits back (ADR-0491, #1752): its chunks
 * were built on history a thinned snapshot dropped, and the rebase applies them to the vault's
 * state instead of leaving them named `history_trimmed`. Two devices, each with a folder of its own
 * that a test syncs by hand, as a sync provider copies files without removing any.
 */

function identity(replica: string, fill: number): DeviceIdentity {
  return { replica, seed: new Uint8Array(32).fill(fill), name: `Device ${fill}`, plugins: {} };
}

const LAPTOP = identity(REPLICA_A, 1);
const PHONE = identity(REPLICA_C, 2);

/**
 * Copies every file of `from` to `to`, folders and all.
 */
async function copyTree(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    if (entry.isDirectory) await copyTree(join(from, entry.name), join(to, entry.name));
    else await Deno.copyFile(join(from, entry.name), join(to, entry.name));
  }
}

/**
 * One device's folder and its storage.
 */
interface Device {
  readonly folder: string;
  readonly storage: VaultStorage;
}

/**
 * Two devices of one vault: the laptop made it and admitted the phone, which then took its own
 * copy of the folder. Removed after `run`.
 */
async function withTwoDevices(run: (laptop: Device, phone: Device) => Promise<void>) {
  const base = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-trimmed-" }));
  try {
    const folder = join(base, "laptop");
    const { storage } = await createVault(folder, new Date(), null, null, LAPTOP);
    const joined = await openVault(folder, null, PHONE);
    const ownerTrust = present(trustOf(storage));
    await ownerTrust.refresh();
    const known = present(ownerTrust.ledger.device(REPLICA_C));
    await ownerTrust.admit(REPLICA_C, known.key, "member");
    await present(trustOf(joined.storage)).refresh();
    const phoneFolder = join(base, "phone");
    await copyTree(folder, phoneFolder);
    const phone = (await openVault(phoneFolder, null, PHONE)).storage;
    await run({ folder, storage }, { folder: phoneFolder, storage: phone });
  } finally {
    await removeWithRetry(base);
  }
}

/**
 * The laptop makes a board with one note and the phone copies it and reads it. The laptop then
 * adds notes up to 200 days on and thins the board under a retention of seven days, the phone
 * away the whole time. The phone, still on what it copied, adds a note and the laptop's files
 * reach it, none removed. Returns the board's id and the phone's old chunk of the laptop.
 */
async function awayAndThinned(laptop: Device, phone: Device): Promise<string> {
  const { id, store, board } = await at(START, () => createBoard(laptop.storage, REPLICA_A));
  await noteAt(store, board, "h1", START + HOUR);
  await syncFolder(laptop.folder, phone.folder, boardFolder(id));
  const onPhone = await openBoard(phone.storage, id, REPLICA_C);
  await noteAt(store, board, "h2", START + 2 * HOUR);
  await noteAt(store, board, "recent", START + 200 * DAY);
  await compactDocument((await openBoard(laptop.storage, id, REPLICA_A)).store, 32, "7d");
  await noteAt(onPhone.store, onPhone.board, "late", START + 41 * DAY);
  await syncFolder(laptop.folder, phone.folder, boardFolder(id));
  return id;
}

Deno.test("trimmed rebase: a device away past the grace gets its edits back on the thinned board", async () => {
  await withTwoDevices(async (laptop, phone) => {
    const id = await awayAndThinned(laptop, phone);
    const own = `${boardFolder(id)}/changes/${REPLICA_C}`;
    assertEquals(filesIn(phone.folder, own), ["000001.chg"]);
    const opened = await openBoard(phone.storage, id, REPLICA_C);
    assert(opened.board.blocks().has("late"));
    assert(opened.board.blocks().has("recent"));
    assertEquals(opened.store.skipped, []);
    // One chunk withdrew the trimmed one, whose file is gone.
    assertEquals(filesIn(phone.folder, own), ["000002.chg"]);
    // The laptop reads the phone's chunk and has the note.
    await syncFolder(phone.folder, laptop.folder, boardFolder(id));
    const onLaptop = await openBoard(laptop.storage, id, REPLICA_A);
    assert(onLaptop.board.blocks().has("late"));
    assert(onLaptop.board.blocks().has("recent"));
    assertEquals(onLaptop.store.skipped, []);
  });
});

Deno.test("trimmed rebase: the old board stays while a chunk waits and goes once it is rebased", async () => {
  await withTwoDevices(async (laptop, phone) => {
    const id = await awayAndThinned(laptop, phone);
    const oldChunk = `${boardFolder(id)}/changes/${REPLICA_A}/000001.chg`;
    // While the phone's chunk waits, the old chunk it was built on is not let go, whatever the
    // laptop removed: the pass sends it again.
    assertEquals(await supersededHere(phone.storage, [oldChunk]), []);
    await openBoard(phone.storage, id, REPLICA_C);
    // Once the chunk is rebased the laptop's removal is vouched for like any other.
    assertEquals(await supersededHere(phone.storage, [oldChunk]), [oldChunk]);
  });
});

Deno.test("trimmed rebase: when the old board is gone the chunk stays named and kept, nothing lost", async () => {
  await withTwoDevices(async (laptop, phone) => {
    const id = await awayAndThinned(laptop, phone);
    // A build that dropped the old chunks before this one held them back.
    const laptopChunks = join(phone.folder, boardFolder(id), "changes", REPLICA_A);
    for (const name of filesIn(phone.folder, `${boardFolder(id)}/changes/${REPLICA_A}`)) {
      await Deno.remove(join(laptopChunks, name));
    }
    const opened = await openBoard(phone.storage, id, REPLICA_C);
    assertEquals(opened.store.skipped.map((file) => file.problem), ["history_trimmed"]);
    assert(!opened.board.blocks().has("late"));
    assertEquals(filesIn(phone.folder, `${boardFolder(id)}/changes/${REPLICA_C}`), ["000001.chg"]);
  });
});

Deno.test("trimmed rebase: a quit before the trimmed file is removed leaves a board that reads right", async () => {
  await withTwoDevices(async (laptop, phone) => {
    const id = await awayAndThinned(laptop, phone);
    const trimmed = join(phone.folder, boardFolder(id), "changes", REPLICA_C, "000001.chg");
    const bytes = await Deno.readFile(trimmed);
    await openBoard(phone.storage, id, REPLICA_C);
    // The rebase wrote its chunk, then the device quit before the old file went.
    await Deno.writeFile(trimmed, bytes);
    const reopened = await openBoard(phone.storage, id, REPLICA_C);
    assert(reopened.board.blocks().has("late"));
    assertEquals(reopened.store.skipped, []);
    assertEquals(
      filesIn(phone.folder, `${boardFolder(id)}/changes/${REPLICA_C}`),
      ["000001.chg", "000002.chg"],
    );
  });
});
