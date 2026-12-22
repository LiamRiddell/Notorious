/**
 * Chunks written before chunks carried their signed inventory (#2214, ADR-0444) still open
 * (parity_22, #2234): vault format 3 wrote chunk format 2 first, so every vault made while it was
 * being built holds chunks of that format. They are read as chunks with an empty inventory, and
 * keep every other check: replica, number, hash and signature. A chunk from before vault format 3
 * (format 1) and any hostile file are still refused by name, and this build writes format 3 only.
 * The evidence is a copy of a vault made by the build just before #2214 (`fixtures/parityVault3`).
 */
import "#every-plugin-model";
import { assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { present } from "#test-kit";
import { Board, CrdtDocument, migrateBoard, VaultTree } from "@notorious/model";
import {
  boardFolder,
  CHUNK_FORMAT,
  chunkName,
  createBoard,
  createVault,
  decodeChunk,
  type DeviceIdentity,
  deviceKeyFrom,
  DocumentStore,
  encodeChunk,
  openBoard,
  openVault,
  readChunkFile,
  VaultFileError,
  type VaultStorage,
} from "../module.ts";
import { signWith } from "../src/deviceKeys.ts";
import { chunkSignedBytes } from "../src/files.ts";

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_C = "01JB8Q00000000000000000CCC";
const LAPTOP: DeviceIdentity = {
  replica: REPLICA_A,
  seed: new Uint8Array(32).fill(1),
  name: "Laptop",
  plugins: {},
};
const STRANGER = new Uint8Array(32).fill(9);

/**
 * Where the fields of a chunk's header sit: the withdrawn count, the inventory count after it (a
 * format 3 field only) and the signature after that.
 */
const WITHDRAWN_AT = 74;
const INVENTORY_AT = WITHDRAWN_AT + 2;

/**
 * A chunk as this build before #2214 wrote it: format 2, the header of a format 3 chunk with no
 * inventory count, signed over that header and the folder with `seed`'s key.
 */
async function format2(
  folder: string,
  replica: string,
  number: number,
  payload: Uint8Array,
  seed: Uint8Array,
): Promise<Uint8Array> {
  const key = await deviceKeyFrom(seed);
  const current = await encodeChunk(replica, number, payload, { folder, signer: null });
  const header = current.slice(0, INVENTORY_AT);
  header[4] = 2;
  const signature = await signWith(key, chunkSignedBytes(folder, header));
  const body = current.subarray(current.byteLength - payload.byteLength);
  return Uint8Array.from([...header, ...signature, ...body]);
}

/**
 * Runs `run` with a vault in a fresh folder, its first device `LAPTOP`.
 */
async function withVault(run: (storage: VaultStorage, root: string) => Promise<void>) {
  const base = await Deno.makeTempDir({ prefix: "notorious-older-chunks-" });
  try {
    const root = join(base, "vault");
    const { storage } = await createVault(root, new Date(), null, null, LAPTOP);
    await run(storage, root);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
}

/**
 * The update `writer` makes to `state`: a note `id` added.
 */
function noteAs(state: Uint8Array, writer: string, id: string): Uint8Array {
  const document = CrdtDocument.create(writer);
  document.import(state);
  const before = document.version();
  Board.open(document).addBlock({ id, kind: "note", x: 0, y: 0, w: 10, h: 10 });
  return document.exportSince(before);
}

Deno.test("older chunks: a format 2 chunk on this device's disk is read with an empty inventory", async () => {
  await withVault(async (storage) => {
    const { id, store } = await createBoard(storage, REPLICA_A);
    await store.save();
    const folder = boardFolder(id);
    const state = store.document.exportSince(null);
    const bytes = await format2(
      folder,
      REPLICA_A,
      5,
      noteAs(state, REPLICA_A, "n5"),
      LAPTOP.seed,
    );
    assertEquals(bytes[4], 2);
    const file = await readChunkFile(bytes, { replica: REPLICA_A, number: 5 });
    assertEquals(file.inventory, []);
    // Opened under the vault's ledger, its signature checks and its edit is in the board.
    await storage.create(`${folder}/changes/${REPLICA_A}/${chunkName(5)}`, bytes);
    const reopened = await openBoard(storage, id, REPLICA_A);
    assertEquals(reopened.store.skipped, []);
    assertEquals([...reopened.board.blocks().keys()], ["n5"]);
  });
});

Deno.test("older chunks: this build writes format 3, and the next chunk after a format 2 one is format 3", async () => {
  await withVault(async (storage, root) => {
    const { id, store } = await createBoard(storage, REPLICA_A);
    const folder = boardFolder(id);
    await store.save();
    const state = store.document.exportSince(null);
    await storage.create(
      `${folder}/changes/${REPLICA_A}/${chunkName(7)}`,
      await format2(folder, REPLICA_A, 7, noteAs(state, REPLICA_A, "n7"), LAPTOP.seed),
    );
    const opened = await openBoard(storage, id, REPLICA_A);
    opened.board.addBlock({ id: "later", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await opened.store.save();
    const names = [];
    for await (const entry of Deno.readDir(join(root, folder, "changes", REPLICA_A))) {
      names.push(entry.name);
    }
    const newest = names.sort().at(-1) ?? "";
    const bytes = await Deno.readFile(join(root, folder, "changes", REPLICA_A, newest));
    assertEquals([newest > chunkName(7), bytes[4]], [true, CHUNK_FORMAT]);
  });
});

Deno.test("older chunks: a forged format 2 chunk is refused by its signature, its replica and its hash", async () => {
  await withVault(async (storage) => {
    const { id, store } = await createBoard(storage, REPLICA_A);
    await store.save();
    const folder = boardFolder(id);
    const state = store.document.exportSince(null);
    const payload = noteAs(state, REPLICA_A, "forged");
    // Signed by a key the vault's ledger does not hold for this replica.
    await storage.create(
      `${folder}/changes/${REPLICA_A}/${chunkName(3)}`,
      await format2(folder, REPLICA_A, 3, payload, STRANGER),
    );
    // A format 3 chunk relabeled as format 2: its signature covers other bytes.
    const relabeled = await encodeChunk(REPLICA_A, 4, payload, {
      folder,
      signer: async (signed) => signWith(await deviceKeyFrom(LAPTOP.seed), signed),
    });
    const cut = Uint8Array.from([
      ...relabeled.slice(0, INVENTORY_AT),
      ...relabeled.slice(INVENTORY_AT + 2),
    ]);
    cut[4] = 2;
    await storage.create(`${folder}/changes/${REPLICA_A}/${chunkName(4)}`, cut);
    // A valid format 2 chunk with its payload changed: the hash no longer matches.
    const tampered = await format2(folder, REPLICA_A, 6, payload, LAPTOP.seed);
    tampered[tampered.byteLength - 1] = (tampered[tampered.byteLength - 1] ?? 0) ^ 0xff;
    await storage.create(`${folder}/changes/${REPLICA_A}/${chunkName(6)}`, tampered);
    // A format 2 chunk in the wrong replica's folder.
    await storage.create(
      `${folder}/changes/${REPLICA_C}/${chunkName(1)}`,
      await format2(folder, REPLICA_A, 1, payload, LAPTOP.seed),
    );
    const reopened = await openBoard(storage, id, REPLICA_A);
    const problems = new Map(reopened.store.skipped.map((file) => [file.path, file.problem]));
    assertEquals(problems.get(`${folder}/changes/${REPLICA_A}/${chunkName(3)}`), "bad_signature");
    assertEquals(problems.get(`${folder}/changes/${REPLICA_A}/${chunkName(4)}`), "bad_signature");
    assertEquals(problems.get(`${folder}/changes/${REPLICA_A}/${chunkName(6)}`), "hash_mismatch");
    assertEquals(problems.get(`${folder}/changes/${REPLICA_C}/${chunkName(1)}`), "wrong_replica");
    assertEquals([...reopened.board.blocks().keys()], [], "none of the forged edits came in");
  });
});

Deno.test("older chunks: a chunk from before vault format 3 and hostile files are refused by name, never as damage of no name", async () => {
  const payload = new Uint8Array([1, 2, 3, 4]);
  const good = await encodeChunk(REPLICA_A, 3, payload, { folder: "docs/x", signer: null });
  const expected = { replica: REPLICA_A, number: 3 };
  const named = async (bytes: Uint8Array) => {
    const error = await assertRejects(() => decodeChunk(bytes, expected), VaultFileError);
    return error.problem;
  };
  const one = good.slice();
  one[4] = 1;
  assertEquals(await named(one), "older_format");
  const zero = good.slice();
  zero[4] = 0;
  assertEquals(await named(zero), "older_format");
  const newer = good.slice();
  newer[4] = 4;
  assertEquals(await named(newer), "newer_format");
  assertEquals(await named(new Uint8Array()), "truncated");
  assertEquals(await named(new Uint8Array(200).fill(0x41)), "bad_magic");
  assertEquals(await named(good.slice(0, good.byteLength - 9)), "truncated");
  // A format 2 header that claims more withdrawn numbers than the file has bytes for.
  const short = good.slice(0, INVENTORY_AT);
  short[4] = 2;
  new DataView(short.buffer).setUint16(WITHDRAWN_AT, 0xffff);
  assertEquals(await named(short), "truncated");
  const longer = Uint8Array.from([...good.slice(0, INVENTORY_AT), ...new Uint8Array(70)]);
  longer[4] = 2;
  assertEquals(["truncated", "hash_mismatch"].includes(await named(longer)), true);
});

Deno.test("older chunks: the review vault, byte for byte, opens under its own ledger with every project, board and block", async () => {
  // A byte copy of the owner's review vault "Parity vault 3", written by the build before #2214,
  // opened as a device that is not in its ledger (the copy's own key is on another machine). Its
  // chunks are checked against the ledger as the app checks them: format 2, signed over the
  // header and `notorious.chunk.2`. The test never writes to the fixture itself.
  const base = await Deno.makeTempDir({ prefix: "notorious-parity-vault-" });
  try {
    const folder = join(base, "Parity vault 3");
    await copyFolder(fromFileUrl(new URL("./fixtures/parityVault3/", import.meta.url)), folder);
    const reader = {
      replica: REPLICA_C,
      seed: new Uint8Array(32).fill(5),
      name: "Reader",
      plugins: {},
    };
    const { storage } = await openVault(folder, null, reader);
    const tree = await DocumentStore.open(storage, "tree", reader.replica);
    assertEquals(tree.skipped, [], "no change file of the tree is skipped or refused");
    const entries = new VaultTree(tree.document).entries();
    assertEquals(entries.filter((entry) => entry.kind === "project").length, 1);
    const boards = entries.filter((entry) => entry.kind === "board");
    assertEquals(boards.length, 2);
    const counts = new Map<string, number>();
    for (const entry of boards) {
      const documentId = present(entry.documentId);
      // Read only: this device is not admitted, so the steps run in memory and nothing is saved.
      const store = await DocumentStore.open(storage, boardFolder(documentId), reader.replica);
      assertEquals(store.skipped, [], documentId);
      migrateBoard(store.document);
      counts.set(entry.name, Board.open(store.document).blocks().size);
    }
    assertEquals([...counts.values()].sort(), [0, 8]);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});

/**
 * Copies every file of `from` into `to`.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) await copyFolder(source, target);
    else await Deno.copyFile(source, target);
  }
}
