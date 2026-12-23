/**
 * Chunks held below a plugin's floor never reach the backend (ADR-0449, ADR-0408 §3), through a
 * real pass and a real warden on a message port, answered by the vault worker's own code from real
 * signed chunks and a real ledger. An old device (it runs tables 1 where the vault's floor is 3)
 * saves a board with a table and a board with a note: a pass sends the note board's chunks and the
 * table board's chunk before its table was added (ADR-0487), and leaves the rest of the table
 * board's on the device, which a second pass and a push pass leave out again, and a held chunk's
 * file is still on disk.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { MemoryStorage } from "@notorious/storage/memory";
import { fullPass, PortWarden, pushPass, SyncKey, SyncRecord, walkFiles } from "@notorious/sync";
import {
  boardFolder,
  createBoard,
  createVault,
  type DeviceIdentity,
  heldAmong,
  HeldChunks,
  openVault,
  serveWarden,
  trustOf,
  vaultFloors,
} from "@notorious/vault";
import type { BlockKind } from "@notorious/protocol";
import { removeWithRetry } from "#test-kit";

const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 5 + 1) % 256);

/**
 * A device, its key from `fill`, running `plugins`.
 */
function device(replica: string, fill: number, plugins: Record<string, number>): DeviceIdentity {
  return { replica, seed: new Uint8Array(32).fill(fill), name: `Device ${fill}`, plugins };
}

const LAPTOP = device("01JB8Q00000000000000000AAA", 1, { tables: 3 });
const PHONE = device("01JB8Q00000000000000000BBB", 2, { tables: 1 });

Deno.test("held through sync: a pass sends the note board and keeps the table board's chunks on the device", async () => {
  const base = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-held-sync-" }));
  const channel = new MessageChannel();
  try {
    const folder = join(base, "vault");
    const { storage: laptop } = await createVault(folder, new Date(), null, null, LAPTOP);
    // The laptop raises the floor for tables to 3, and the phone, an older build, joins.
    await vaultFloors(laptop);
    const { storage: phone } = await openVault(folder, null, PHONE);
    const owner = trustOf(laptop);
    assert(owner !== null);
    await owner.refresh();
    const joined = owner.ledger.device(PHONE.replica);
    assert(joined !== undefined);
    await owner.admit(PHONE.replica, joined.key, "member");
    await trustOf(phone)?.refresh();
    const make = async (kind: BlockKind) => {
      const { id, store, board } = await createBoard(phone, PHONE.replica);
      board.addBlock({ id: "b", kind, x: 0, y: 0, w: 300, h: 200 });
      board.commit("block");
      await store.save();
      return `${boardFolder(id)}/changes/${PHONE.replica}`;
    };
    const tableChunks = await make("table");
    const noteChunks = await make("note");
    // A pass over the phone's folder, its warden the vault worker's own answer.
    const held = new HeldChunks(PHONE.replica);
    serveWarden(channel.port2, {
      storage: () => phone,
      held: (uploads) => heldAmong({ storage: phone, held }, uploads),
    });
    const warden = new PortWarden(channel.port1, 30_000);
    const key = await SyncKey.from(KEY);
    const remote = new MemoryStorage();
    const record = await SyncRecord.load(new MemoryStorage(), key.checkHex);
    const sides = { local: phone, remote, key, record, warden };
    const first = await fullPass(sides);
    assertEquals(first.refused, []);
    const onBackend = async (own: string) =>
      [...await walkFiles(remote)].filter((path) => path.startsWith(own));
    assert((await onBackend(noteChunks)).length > 0, "the note board's chunks are sent");
    // Held from the first chunk that touches tables on (ADR-0487): the chunk that made the board,
    // before the table block was added, goes; the chunk with the table and every one after stay.
    const before = `${tableChunks}/000001.chg`;
    assertEquals(await onBackend(tableChunks), [before], "only the chunk before the table is sent");
    // The rest are in the held list, and their files are still on the device.
    const heldPaths = await held.paths();
    assert(heldPaths.length > 0 && heldPaths.every((path) => path.startsWith(tableChunks)));
    assertFalse(heldPaths.includes(before), "the chunk sent is not held");
    for (const path of heldPaths) assert((await walkFiles(phone)).has(path));
    // A second pass and a push pass leave them out again, and send nothing of the table board.
    await fullPass(sides);
    await pushPass(sides);
    assertEquals(await onBackend(tableChunks), [before]);
    assertEquals(await held.paths(), heldPaths);
    warden.close();
  } finally {
    channel.port1.close();
    channel.port2.close();
    await removeWithRetry(base);
  }
});
