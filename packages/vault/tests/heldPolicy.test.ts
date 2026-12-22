/**
 * @module
 * Which of a device's chunks are held back from sync (ADR-0449, ADR-0487, ADR-0408 §3): the own chunks of
 * a document that holds data of a plugin this build runs below the vault's floor, among the files
 * a pass is about to upload, and only those. Held stays held: the files are written to the held
 * list at once. The acknowledgment stops before a document's first held chunk (§3). Hostile: paths
 * of another device, paths that climb out, prototype names, a flood of files, a document that
 * cannot be read, and a vault opened without a device.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BlockKind } from "@notorious/protocol";
import type { VaultStorage } from "@notorious/storage";
import {
  createBoard,
  createVault,
  type DeviceIdentity,
  DocumentStore,
  openVault,
  trustOf,
} from "../module.ts";
import { chunkName } from "../src/files.ts";
import { ownLastChunks } from "../src/floorDecisions.ts";
import { heldAmong, outdatedPlugins } from "../src/heldPolicy.ts";
import { HeldChunks } from "../src/heldChunks.ts";
import { vaultFloors } from "../src/vaultDevices.ts";

/**
 * A device, its key from `fill`, running `plugins`.
 */
function device(replica: string, fill: number, plugins: Record<string, number>): DeviceIdentity {
  return { replica, seed: new Uint8Array(32).fill(fill), name: `Device ${fill}`, plugins };
}

/**
 * The laptop runs tables 3 and raises its floor; the phone, an older build, runs tables 1.
 */
const LAPTOP = device("01JB8Q00000000000000000AAA", 1, { tables: 3 });
const PHONE = device("01JB8Q00000000000000000BBB", 2, { tables: 1 });

/**
 * A vault the laptop made and the phone joined, the floor raised: `run` gets the phone's storage
 * and the laptop's, and a held list of the phone's.
 */
async function withFloor(
  run: (
    phone: VaultStorage,
    laptop: VaultStorage,
    held: HeldChunks,
    folder: string,
  ) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-held-" }));
  try {
    const folder = join(root, "vault");
    const { storage: laptop } = await createVault(folder, new Date(), null, null, LAPTOP);
    // The laptop's first ask raises the floor for tables to 3.
    await vaultFloors(laptop);
    const { storage: phone } = await openVault(folder, null, PHONE);
    const owner = present(trustOf(laptop));
    await owner.refresh();
    const joined = present(owner.ledger.device(PHONE.replica));
    await owner.admit(PHONE.replica, joined.key, "member");
    await present(trustOf(phone)).refresh();
    await run(phone, laptop, new HeldChunks(PHONE.replica), folder);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A board of the phone's with `kinds` as blocks, saved as one chunk of its own: answers its folder
 * and the chunk's path.
 */
async function boardOf(
  storage: VaultStorage,
  kinds: readonly BlockKind[],
): Promise<{ folder: string; chunk: string; number: number }> {
  const { id, store, board } = await createBoard(storage, PHONE.replica);
  for (const [index, kind] of kinds.entries()) {
    board.addBlock({ id: `b${index}`, kind, x: index * 400, y: 0, w: 300, h: 200 });
  }
  board.commit("blocks");
  await store.save();
  const folder = `docs/${id}`;
  const own = `${folder}/changes/${PHONE.replica}`;
  const names = (await storage.list(own)).map((entry) => entry.name).sort();
  const last = names.at(-1);
  assert(last !== undefined, "the board's chunk is written");
  return { folder, chunk: `${own}/${last}`, number: names.length };
}

Deno.test("held policy: a plugin is outdated when its floor is above what this device's record runs", async () => {
  await withFloor((phone, laptop) => {
    const phoneLedger = present(trustOf(phone)).ledger;
    assertEquals([...outdatedPlugins(phoneLedger, PHONE.replica)], ["tables"]);
    // The laptop runs the floor, a device the ledger does not know runs version 1 of everything.
    assertEquals([...outdatedPlugins(present(trustOf(laptop)).ledger, LAPTOP.replica)], []);
    assertEquals(
      [...outdatedPlugins(phoneLedger, "01JB8Q00000000000000000ZZZ")],
      ["tables"],
    );
    return Promise.resolve();
  });
});

Deno.test("held policy: the own chunks of a document holding an outdated plugin's data are held, and no other", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const withTable = await boardOf(phone, ["note", "table"]);
    const plain = await boardOf(phone, ["note", "sticky"]);
    const answered = await heldAmong({ storage: phone, held }, [withTable.chunk, plain.chunk]);
    assertEquals(answered, [withTable.chunk]);
    // Written to the held list at once: held after a restart, with no question naming it.
    assertEquals(await held.paths(), [withTable.chunk]);
    assertEquals(await heldAmong({ storage: phone, held }, []), [withTable.chunk]);
  });
});

Deno.test("held policy: a chunk held stays held, and a later chunk of the document is held with it", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["table"]);
    await heldAmong({ storage: phone, held }, [board.chunk]);
    // The person goes on editing another block of the same board: its next chunk is held too.
    const store = await DocumentStore.open(phone, board.folder, PHONE.replica);
    Board.open(store.document).addBlock({ id: "more", kind: "note", x: 0, y: 500, w: 300, h: 200 });
    store.document.commit("more");
    await store.save();
    const next = `${board.folder}/changes/${PHONE.replica}/${chunkName(board.number + 1)}`;
    assertEquals(await heldAmong({ storage: phone, held }, [next]), [board.chunk, next]);
  });
});

Deno.test("held policy: a path that is not this device's own chunk holds nothing", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["table"]);
    const other = board.chunk.replace(PHONE.replica, LAPTOP.replica);
    const hostile = [
      other,
      `${board.folder}/changes/${PHONE.replica}/../../${PHONE.replica}/000001.chg`,
      `${board.folder}/changes/${PHONE.replica}/000001.chg `,
      `${board.folder}/changes/${PHONE.replica}/1.chg`,
      `docs/not-an-id/changes/${PHONE.replica}/000001.chg`,
      `assets/changes/${PHONE.replica}/000001.chg`,
      "tree/changes/x/000001.chg",
      "../../etc/passwd",
      "",
      ...PROTOTYPE_WORDS,
      "x".repeat(5_000),
    ];
    assertEquals(await heldAmong({ storage: phone, held }, hostile), []);
    assertEquals(await held.paths(), []);
  });
});

Deno.test("held policy: the tree and the thread index hold no plugin's data, and a flood stays bounded", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const flood = Array.from(
      { length: 200 },
      (_, index) => `tree/changes/${PHONE.replica}/${chunkName(index + 1)}`,
    );
    assertEquals(await heldAmong({ storage: phone, held }, flood), []);
    assertEquals(await held.paths(), []);
  });
});

Deno.test("held policy: a document that cannot be read is held rather than sent", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["table"]);
    // Its manifest is gone, as on a damaged folder: nothing can say what it holds.
    await phone.remove(`${board.folder}/doc.json`).catch(() => undefined);
    const answered = await heldAmong({ storage: phone, held }, [board.chunk]);
    assertEquals(answered, [board.chunk]);
  });
});

Deno.test("held policy: a vault opened without this device's key holds nothing new", async () => {
  await withFloor(async (phone, _laptop, held, folder) => {
    const board = await boardOf(phone, ["table"]);
    const { storage } = await openVault(folder);
    assertEquals(await heldAmong({ storage, held }, [board.chunk]), []);
    assertEquals(await held.paths(), []);
  });
});

Deno.test("held policy: the acknowledgment stops before a document's first held chunk", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["table"]);
    const own = `${board.folder}/changes/${PHONE.replica}`;
    // The board has its creation chunk and its blocks' chunk; two more follow. The blocks' chunk
    // and the two after it are held, so only the creation chunk ever left.
    for (const number of [board.number + 1, board.number + 2]) {
      await phone.create(`${own}/${chunkName(number)}`, new Uint8Array(1));
    }
    const later = [board.number, board.number + 1, board.number + 2].map((number) =>
      `${own}/${chunkName(number)}`
    );
    await held.hold(later);
    const heldSet = new Set(await held.paths());
    assertEquals((await ownLastChunks(phone, PHONE.replica, heldSet))[board.folder], 1);
    // With nothing held it names the last chunk written, as before.
    assertEquals((await ownLastChunks(phone, PHONE.replica))[board.folder], board.number + 2);
    // A document whose first chunk is held is not named at all: nothing of it was pushed.
    await held.hold([`${own}/${chunkName(1)}`]);
    assertEquals(
      (await ownLastChunks(phone, PHONE.replica, new Set(await held.paths())))[board.folder],
      undefined,
    );
  });
});

/**
 * Edits the phone's board in `folder` with `change`, saves it as the next chunk of its own, and
 * answers that chunk's path.
 */
async function edited(
  storage: VaultStorage,
  folder: string,
  change: (board: Board) => void,
): Promise<string> {
  const store = await DocumentStore.open(storage, folder, PHONE.replica);
  change(Board.open(store.document));
  store.document.commit("edit");
  await store.save();
  const own = `${folder}/changes/${PHONE.replica}`;
  const last = (await storage.list(own)).map((entry) => entry.name).sort().at(-1);
  assert(last !== undefined, "the edit's chunk is written");
  return `${own}/${last}`;
}

Deno.test("held policy: a chunk before the first edit to an outdated plugin's block is sent, from that edit on every chunk is held (ADR-0487)", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["note"]);
    const unrelated = await edited(phone, board.folder, (made) => made.moveBlock("b0", 10, 10));
    const touching = await edited(
      phone,
      board.folder,
      (made) => made.addBlock({ id: "t", kind: "table", x: 0, y: 400, w: 300, h: 200 }),
    );
    const after = await edited(phone, board.folder, (made) => made.moveBlock("b0", 20, 20));
    const answered = await heldAmong({ storage: phone, held }, [
      board.chunk,
      unrelated,
      touching,
      after,
    ]);
    // The first two are sent in order; the table's chunk and the note's edit after it are held.
    assertEquals(answered, [touching, after]);
  });
});

Deno.test("held policy: edits to other blocks of a board that holds an outdated plugin's block are sent when none touches it", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["note", "table"]);
    // The table's chunk left before the floor arrived; the person now edits only the note.
    const note = await edited(phone, board.folder, (made) => made.moveBlock("b0", 5, 5));
    assertEquals(await heldAmong({ storage: phone, held }, [note]), []);
    assertEquals(await held.paths(), []);
  });
});

Deno.test("held policy: moving or resizing the outdated plugin's block touches it", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["note", "table"]);
    const moved = await edited(phone, board.folder, (made) => made.moveBlock("b1", 50, 50));
    assertEquals(await heldAmong({ storage: phone, held }, [moved]), [moved]);
  });
});

Deno.test("held policy: a chunk that touched a block since removed is held, since its kind cannot be read", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["note"]);
    const added = await edited(
      phone,
      board.folder,
      (made) => made.addBlock({ id: "gone", kind: "note", x: 0, y: 300, w: 300, h: 200 }),
    );
    await edited(phone, board.folder, (made) => made.removeBlock("gone"));
    assertEquals(await heldAmong({ storage: phone, held }, [added]), [added]);
  });
});

Deno.test("held policy: a chunk that cannot be read is held with every later chunk of its document", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["note"]);
    const own = `${board.folder}/changes/${PHONE.replica}`;
    const garbled = `${own}/${chunkName(board.number + 1)}`;
    await phone.create(garbled, new Uint8Array([1, 2, 3]));
    const later = `${own}/${chunkName(board.number + 2)}`;
    await phone.create(later, new Uint8Array([4, 5, 6]));
    assertEquals(await heldAmong({ storage: phone, held }, [garbled, later]), [garbled, later]);
  });
});

Deno.test("held policy: a chunk held earlier holds every later chunk, however it is asked about", async () => {
  await withFloor(async (phone, _laptop, held) => {
    const board = await boardOf(phone, ["table"]);
    await heldAmong({ storage: phone, held }, [board.chunk]);
    const unrelated = await edited(phone, board.folder, (made) => made.moveBlock("b0", 1, 1));
    const answered = await heldAmong({ storage: phone, held }, [unrelated]);
    assertEquals(answered, [board.chunk, unrelated].sort());
  });
});
