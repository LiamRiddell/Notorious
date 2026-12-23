import "#sticky-kind";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import {
  boardFolder,
  CHUNK_FORMAT,
  chunkName,
  createBoard,
  createVault,
  type DeviceIdentity,
  encodeChunk,
  type InventoryEntry,
  MAX_INVENTORY,
  openBoard,
  readChunkFile,
  sha256Hex,
  VaultFileError,
  type VaultStorage,
} from "../module.ts";

/**
 * Every chunk carries its replica's signed inventory (ADR-0444, #1680 part b): the write-once files
 * of its folder it vouches for, by name and SHA-256, inside the signed header. A `doc.json` that
 * differs from one a chunk vouches for is listed as a conflict on every device that reads it.
 */

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";
const HASH = "ab".repeat(32);
const payload = new TextEncoder().encode("edits");

async function problem(work: Promise<unknown>): Promise<string> {
  const error = await assertRejects(() => work, VaultFileError);
  return error.problem;
}

Deno.test("chunk inventory: format 3 carries the inventory, read back in name order", async () => {
  assertEquals(CHUNK_FORMAT, 3);
  const inventory: InventoryEntry[] = [
    { name: `snapshots/${"cd".repeat(32)}.snap`, sha256: "cd".repeat(32) },
    { name: "doc.json", sha256: HASH },
  ];
  const bytes = await encodeChunk(REPLICA_A, 2, payload, { inventory, withdrawn: [1] });
  const file = await readChunkFile(bytes, { replica: REPLICA_A, number: 2 });
  assertEquals(file.inventory, [...inventory].reverse());
  assertEquals(file.withdrawn, [1]);
  assertEquals(file.payload, payload);
  // The inventory sits in the header the signature covers.
  assertEquals(new TextDecoder().decode(file.header).includes("doc.json"), true);
  // An empty inventory reads as one.
  const empty = await readChunkFile(await encodeChunk(REPLICA_A, 1, payload), {
    replica: REPLICA_A,
    number: 1,
  });
  assertEquals(empty.inventory, []);
});

Deno.test("chunk inventory: boundary: at most MAX_INVENTORY entries, each named once", async () => {
  const many = Array.from({ length: MAX_INVENTORY }, (_, index) => ({
    name: `snapshots/${index.toString(16).padStart(64, "0")}.snap`,
    sha256: HASH,
  }));
  const bytes = await encodeChunk(REPLICA_A, 1, payload, { inventory: many });
  assertEquals(
    (await readChunkFile(bytes, { replica: REPLICA_A, number: 1 })).inventory.length,
    64,
  );
  const over = [...many, { name: "doc.json", sha256: HASH }];
  assertEquals(
    await problem(encodeChunk(REPLICA_A, 1, payload, { inventory: over })),
    "bad_inventory",
  );
  const twice = [{ name: "doc.json", sha256: HASH }, { name: "doc.json", sha256: HASH }];
  assertEquals(
    await problem(encodeChunk(REPLICA_A, 1, payload, { inventory: twice })),
    "bad_inventory",
  );
});

Deno.test("chunk inventory: hostile: a name outside the folder's write-once files or a bad hash is refused", async () => {
  // Dot segments, a leading slash, a look-alike dot, upper case, another folder, script and size.
  const names = [
    "../doc.json",
    "/doc.json",
    "doc.json/../../notorious.json",
    "doc․json",
    "DOC.JSON",
    "snapshots/../doc.json",
    `snapshots/${"AB".repeat(32)}.snap`,
    "blobs/abcd.png",
    "<script>alert(1)</script>",
    "x".repeat(10_000),
    ...PROTOTYPE_WORDS,
  ];
  for (const name of names) {
    assertEquals(
      await problem(encodeChunk(REPLICA_A, 1, payload, { inventory: [{ name, sha256: HASH }] })),
      "bad_inventory",
      name,
    );
  }
  // A hash that is not 64 lower-case hex digits.
  for (const sha256 of ["", "ab", "zz".repeat(32), HASH.toUpperCase()]) {
    const inventory = [{ name: "doc.json", sha256 }];
    assertEquals(await problem(encodeChunk(REPLICA_A, 1, payload, { inventory })), "bad_inventory");
  }
});

/**
 * Where a chunk's inventory starts when it withdraws nothing.
 */
const INVENTORY_AT = 76;

Deno.test("chunk inventory: hostile: crafted inventory bytes are refused by name", async () => {
  const good = await encodeChunk(REPLICA_A, 1, payload, {
    inventory: [{ name: "doc.json", sha256: HASH }],
  });
  const read = (bytes: Uint8Array) => readChunkFile(bytes, { replica: REPLICA_A, number: 1 });
  // A count past the most an inventory holds.
  const counted = good.slice();
  new DataView(counted.buffer).setUint16(INVENTORY_AT, MAX_INVENTORY + 1);
  assertEquals(await problem(read(counted)), "bad_inventory");
  // A name length that runs past the file.
  const long = good.slice();
  new DataView(long.buffer).setUint16(INVENTORY_AT + 2, 0xffff);
  assertEquals(await problem(read(long)), "truncated");
  // A name changed to one outside the folder, and one that is not UTF-8.
  const outside = good.slice();
  outside.set(new TextEncoder().encode("../x.json"), INVENTORY_AT + 4);
  assertEquals(await problem(read(outside)), "bad_inventory");
  const binary = good.slice();
  binary[INVENTORY_AT + 4] = 0xff;
  assertEquals(await problem(read(binary)), "bad_inventory");
  // Cut short inside the inventory.
  assertEquals(await problem(read(good.slice(0, INVENTORY_AT + 10))), "truncated");
});

const LAPTOP: DeviceIdentity = {
  replica: REPLICA_A,
  seed: new Uint8Array(32).fill(1),
  name: "Laptop",
  plugins: {},
};

async function withVault(
  device: DeviceIdentity | null,
  run: (storage: VaultStorage) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-inventory-" });
  try {
    const { storage } = await createVault(join(base, "vault"), new Date(), null, null, device);
    await run(storage);
  } finally {
    await removeWithRetry(base);
  }
}

Deno.test("chunk inventory: every chunk a board writes vouches for its doc.json, and for a snapshot once written", async () => {
  await withVault(LAPTOP, async (storage) => {
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    const folder = boardFolder(id);
    const documentHash = await sha256Hex(await storage.read(`${folder}/doc.json`));
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    const first = await store.save();
    assert(first !== null);
    const firstFile = await readChunkFile(await storage.read(first), {
      replica: REPLICA_A,
      number: Number(first.slice(-10, -4)),
    });
    assertEquals(firstFile.inventory, [{ name: "doc.json", sha256: documentHash }]);
    // After compaction the next chunk also vouches for the snapshot it wrote.
    const snapshot = await store.compact();
    assert(snapshot !== null);
    board.addBlock({ id: "n2", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    const next = await store.save();
    assert(next !== null);
    const nextFile = await readChunkFile(await storage.read(next), {
      replica: REPLICA_A,
      number: Number(next.slice(-10, -4)),
    });
    const name = snapshot.slice(folder.length + 1);
    assertEquals(nextFile.inventory, [
      { name: "doc.json", sha256: documentHash },
      { name, sha256: name.slice("snapshots/".length, -".snap".length) },
    ]);
    // A board whose files agree lists no conflict.
    const opened = await openBoard(storage, id, REPLICA_A);
    assertEquals(opened.store.skipped.filter((file) => file.problem === "conflict"), []);
  });
});

Deno.test("chunk inventory: hostile: a changed inventory byte breaks the chunk's signature", async () => {
  await withVault(LAPTOP, async (storage) => {
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    const path = await store.save();
    assert(path !== null);
    // The last hash byte of the doc.json entry, just before the signature.
    const bytes = await storage.read(path);
    const changed = bytes.slice();
    const at = INVENTORY_AT + 4 + "doc.json".length + 31;
    changed[at] = (changed[at] ?? 0) ^ 1;
    await storage.remove(path);
    await storage.create(path, changed);
    const opened = await openBoard(storage, id, REPLICA_A);
    assertEquals(opened.board.blocks().size, 0);
    assert(
      opened.store.skipped.some((file) => file.path === path && file.problem === "bad_signature"),
    );
  });
});

/**
 * The other device's edit to a board whose state is `state`: one block added.
 */
function phoneEdit(state: Uint8Array): Uint8Array {
  const document = CrdtDocument.create(REPLICA_B);
  document.import(state);
  const before = document.version();
  Board.open(document).addBlock({ id: "p1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  return document.exportSince(before);
}

Deno.test("chunk inventory: case B: a doc.json that differs from one a chunk vouches for is a conflict", async () => {
  await withVault(null, async (storage) => {
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    const folder = boardFolder(id);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await store.save();
    const watching = (await openBoard(storage, id, REPLICA_A)).store;
    // Another device holds a doc.json of other bytes and writes a chunk vouching for it.
    const other = '{"format":1,"kind":"board"}\n';
    await storage.create(
      `${folder}/changes/${REPLICA_B}/${chunkName(1)}`,
      await encodeChunk(REPLICA_B, 1, phoneEdit(store.document.exportSince(null)), {
        folder,
        inventory: [{ name: "doc.json", sha256: await sha256Hex(new TextEncoder().encode(other)) }],
      }),
    );
    // Opening lists the conflict, and so does a store that was open when the chunk arrived.
    const opened = await openBoard(storage, id, REPLICA_A);
    assertEquals(opened.store.skipped.filter((file) => file.problem === "conflict"), [
      { path: `${folder}/doc.json`, problem: "conflict" },
    ]);
    await watching.refresh();
    await watching.refresh();
    assertEquals(watching.skipped.filter((file) => file.problem === "conflict").length, 1);
  });
});
