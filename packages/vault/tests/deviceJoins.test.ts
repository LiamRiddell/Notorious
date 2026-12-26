/**
 * @module
 * A vault opened on another computer (ADR-0666): a device joins by its own signed record, so a
 * folder copied to a new machine, or opened after the app's own data was wiped, is edited there at
 * once, and the first computer reads what was added. A device an owner revoked stays out, and a
 * record that is not signed with the key it names joins no one.
 */
import "#sticky-kind";
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import type { VaultStorage } from "@notorious/storage";
import type { DeviceIdentity } from "../src/trust.ts";
import { trustOf, UNNAMED_DEVICE } from "../src/trust.ts";
import { createVault, openVault } from "../src/vault.ts";
import { createBoard, openBoard } from "../src/boards.ts";
import { boardFolder } from "../src/document.ts";
import { DeviceKeyError } from "../src/deviceKeys.ts";
import { deviceRows, revokeDevice } from "../src/vaultDevices.ts";
import { removeWithRetry } from "#test-kit";

/**
 * A computer's identity: its replica id and its key's seed.
 */
function computer(letter: string, fill: number, name: string): DeviceIdentity {
  return { replica: letter.repeat(26), seed: new Uint8Array(32).fill(fill), name };
}

const FIRST = computer("A", 1, "Laptop");
const SECOND = computer("B", 2, "Desktop");
const THIRD = computer("C", 3, "Loaner");

/**
 * The names of the blocks of board `id` as the device `who` reads them over `storage`.
 */
async function notesOf(storage: VaultStorage, id: string, who: DeviceIdentity): Promise<string[]> {
  const { board, store } = await openBoard(storage, id, who.replica);
  assertEquals(store.skipped, [], "nothing on the board is refused");
  return [...board.blocks().keys()].sort();
}

/**
 * Adds a note to board `id` as `who` and saves it.
 */
async function addNote(storage: VaultStorage, id: string, who: DeviceIdentity, note: string) {
  const { board, store } = await openBoard(storage, id, who.replica);
  board.addBlock({ id: note, kind: "note", x: 0, y: 0, w: 10, h: 10 });
  board.commit("block");
  await store.save();
}

/**
 * A vault made on the first computer with one board of one note, in a folder removed after `run`.
 */
async function withVault(
  run: (folder: string, first: VaultStorage, board: string) => Promise<void>,
) {
  const base = await Deno.makeTempDir({ prefix: "notorious-joins-" });
  try {
    const folder = join(base, "vault");
    const { storage } = await createVault(folder, new Date(), null, null, FIRST);
    const { id } = await createBoard(storage, FIRST.replica);
    await addNote(storage, id, FIRST, "first");
    await run(folder, storage, id);
  } finally {
    await removeWithRetry(base);
  }
}

Deno.test("joins: a vault opened on another computer is edited there, and each reads the other", async () => {
  await withVault(async (folder, first, id) => {
    const { storage: second } = await openVault(folder, null, SECOND);
    const trust = trustOf(second);
    assert(trust !== null);
    assertEquals([trust.admitted, trust.role], [true, "member"]);
    await addNote(second, id, SECOND, "second");
    assertEquals(await notesOf(second, id, SECOND), ["first", "second"]);
    // The first computer takes the new device from the folder, then reads its note.
    await trustOf(first)?.refresh();
    assertEquals(await notesOf(first, id, FIRST), ["first", "second"]);
    await addNote(first, id, FIRST, "third");
    assertEquals(await notesOf(second, id, SECOND), ["first", "second", "third"]);
  });
});

Deno.test("joins: with the first computer gone for good, new ones go on editing", async () => {
  await withVault(async (folder, _first, id) => {
    const { storage: second } = await openVault(folder, null, SECOND);
    await addNote(second, id, SECOND, "second");
    const { storage: third } = await openVault(folder, null, THIRD);
    await addNote(third, id, THIRD, "third");
    assertEquals(await notesOf(third, id, THIRD), ["first", "second", "third"]);
  });
});

Deno.test("joins: a new board made on another computer opens on the first", async () => {
  await withVault(async (folder, first) => {
    const { storage: second } = await openVault(folder, null, SECOND);
    const { id } = await createBoard(second, SECOND.replica);
    await addNote(second, id, SECOND, "madeThere");
    await trustOf(first)?.refresh();
    assertEquals(await notesOf(first, id, FIRST), ["madeThere"]);
  });
});

Deno.test("hostile: a device an owner revoked does not join again by opening the vault", async () => {
  await withVault(async (folder, first, id) => {
    const { storage: second } = await openVault(folder, null, SECOND);
    await addNote(second, id, SECOND, "before");
    await trustOf(first)?.refresh();
    const { store } = await openBoard(first, id, FIRST.replica);
    await revokeDevice(first, SECOND.replica, [store]);
    const { storage: again } = await openVault(folder, null, SECOND);
    assertEquals(trustOf(again)?.admitted, false);
    await assertRejects(() => addNote(again, id, SECOND, "after"), DeviceKeyError);
    assertEquals(await notesOf(first, id, FIRST), ["before", "first"]);
  });
});

Deno.test("hostile: a record signed with another key than the one it names joins no one", async () => {
  await withVault(async (folder, first) => {
    // The second computer's record, its key swapped for the third's: the signature no longer fits.
    await openVault(folder, null, SECOND);
    await openVault(folder, null, THIRD);
    const path = `devices/${SECOND.replica}/000001.dev`;
    const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    const keyIn = (record: string) => /\\"key\\":\\"([^\\]+)\\"/.exec(record)?.[1] ?? "";
    const record = text(await first.read(path));
    const other = text(await first.read(`devices/${THIRD.replica}/000001.dev`));
    assertNotEquals(keyIn(record), "");
    const forged = record.replace(keyIn(record), keyIn(other));
    assertNotEquals(forged, record);
    await first.remove(path);
    await first.create(path, new TextEncoder().encode(forged));
    const trust = trustOf(first);
    await trust?.refresh();
    assertEquals(trust?.ledger.device(SECOND.replica), undefined);
    assert(trust?.ledger.device(THIRD.replica) !== undefined);
  });
});

Deno.test("joins: a computer given no name is listed without one, on every computer", async () => {
  await withVault(async (folder, first) => {
    const unnamed: DeviceIdentity = { replica: SECOND.replica, seed: SECOND.seed };
    const { storage: second } = await openVault(folder, null, unnamed);
    // Its record still holds a name, since every build before this one needs one there.
    assertEquals(trustOf(second)?.ledger.device(SECOND.replica)?.name, UNNAMED_DEVICE);
    await trustOf(first)?.refresh();
    const listed = (storage: VaultStorage, replica: string) =>
      deviceRows(storage, replica).map((row) => [row.name, row.thisDevice]);
    assertEquals(listed(first, FIRST.replica), [["Laptop", true], [null, false]]);
    assertEquals(listed(second, SECOND.replica), [["Laptop", false], [null, true]]);
  });
});

Deno.test("joins: edge: only the exact words an unnamed computer signs read as no name", async () => {
  for (const name of ["this device", "This device ", "constructor"]) {
    await withVault(async (folder, first) => {
      await openVault(folder, null, computer("B", 2, name));
      await trustOf(first)?.refresh();
      assertEquals(deviceRows(first, FIRST.replica).map((row) => row.name), ["Laptop", name]);
    });
  }
});

Deno.test("joins: every computer reads the same devices, whatever order it met them in", async () => {
  await withVault(async (folder, first, id) => {
    const { storage: third } = await openVault(folder, null, THIRD);
    const { storage: second } = await openVault(folder, null, SECOND);
    const lists: string[][] = [];
    for (const storage of [first, second, third]) {
      const trust = trustOf(storage);
      await trust?.refresh();
      lists.push(
        [...(trust?.ledger.devices.values() ?? [])].map((row) => `${row.name} ${row.role}`),
      );
    }
    assertEquals(lists[0], ["Laptop owner", "Desktop member", "Loaner member"]);
    assertEquals(lists[1], lists[0]);
    assertEquals(lists[2], lists[0]);
    assertEquals(boardFolder(id).length > 0, true);
  });
});
