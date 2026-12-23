import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import type { WardenReply } from "@notorious/protocol";
import {
  boardFolder,
  chunkName,
  createBoard,
  createVault,
  type DeviceIdentity,
  deviceKeyFrom,
  encodeChunk,
  openBoard,
  serveWarden,
  supersededHere,
  type VaultStorage,
} from "../module.ts";
import { signWith } from "../src/deviceKeys.ts";
import { IOError } from "@notorious/validation/errors";

/**
 * The vault worker's word to the sync worker (ADR-0444, #1680): a file gone from one side counts as
 * removed by the vault's rules only when a newer file here verifies and stands for it. The
 * security review's attacks: a dropped chunk, a planted higher number, a forged withdrawal, an
 * unsigned snapshot, and questions naming places outside the vault path schema.
 */

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";

function device(replica: string, fill: number): DeviceIdentity {
  return { replica, seed: new Uint8Array(32).fill(fill), name: `Device ${fill}`, plugins: {} };
}

const LAPTOP = device(REPLICA_A, 1);
const PHONE = device(REPLICA_B, 2);

/**
 * The laptop's last chunk of the test board: the board's first chunk, then a chunk a save.
 */
const LAST = 4;

/**
 * A vault made by the laptop with one board saved three times, so its folder holds the laptop's
 * chunks 1 to `LAST`.
 */
async function withBoard(
  run: (storage: VaultStorage, folder: string, state: Uint8Array) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-warden-" });
  try {
    const { storage } = await createVault(join(base, "vault"), new Date(), null, null, LAPTOP);
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    for (const block of ["n1", "n2", "n3"]) {
      board.addBlock({ id: block, kind: "note", x: 0, y: 0, w: 10, h: 10 });
      await store.save();
    }
    await run(storage, boardFolder(id), store.document.exportSince(null));
  } finally {
    await removeWithRetry(base);
  }
}

const chunkPath = (folder: string, replica: string, number: number) =>
  `${folder}/changes/${replica}/${chunkName(number)}`;

/**
 * Writes chunk `number` of `replica` in `folder`, a block added to `state`, signed with `seed`.
 */
async function writeChunk(
  storage: VaultStorage,
  folder: string,
  chunk: { replica: string; number: number; seed: Uint8Array; withdrawn?: readonly number[] },
  state: Uint8Array,
): Promise<string> {
  const document = CrdtDocument.create(chunk.replica);
  document.import(state);
  const before = document.version();
  Board.open(document).addBlock({ id: `b${chunk.number}`, kind: "note", x: 0, y: 0, w: 1, h: 1 });
  const key = await deviceKeyFrom(chunk.seed);
  const bytes = await encodeChunk(chunk.replica, chunk.number, document.exportSince(before), {
    folder,
    signer: (signed) => signWith(key, signed),
    withdrawn: chunk.withdrawn ?? [],
  });
  const path = chunkPath(folder, chunk.replica, chunk.number);
  await storage.create(path, bytes);
  return path;
}

Deno.test("sync warden: chunks a signed snapshot holds are the rules' to remove, the last one never", async () => {
  await withBoard(async (storage, folder) => {
    // The snapshot holds every chunk; compaction removes all but the last, which it keeps.
    const id = folder.split("/").at(-1) ?? "";
    const opened = await openBoard(storage, id, REPLICA_A);
    present(await opened.store.compact());
    const paths = [1, 2, 3, LAST].map((number) => chunkPath(folder, REPLICA_A, number));
    for (const path of paths.slice(0, -1)) await storage.remove(path);
    assertEquals(await supersededHere(storage, paths), paths.slice(0, -1));
  });
});

Deno.test("sync warden: hostile: a dropped chunk with no snapshot holding it is never the rules'", async () => {
  await withBoard(async (storage, folder) => {
    // The backend dropped chunk 2; chunk 3 verifies, but nothing holds chunk 2's changes.
    const dropped = chunkPath(folder, REPLICA_A, 2);
    await storage.remove(dropped);
    assertEquals(await supersededHere(storage, [dropped]), []);
  });
});

Deno.test("sync warden: hostile: a planted higher number, or one signed by another key, vouches for nothing", async () => {
  await withBoard(async (storage, folder, state) => {
    const last = chunkPath(folder, REPLICA_A, LAST);
    // A keyless backend plants bytes as chunk 9; another device signs one in the laptop's folder.
    await storage.create(chunkPath(folder, REPLICA_A, 9), new TextEncoder().encode("planted"));
    await writeChunk(storage, folder, { replica: REPLICA_A, number: 10, seed: PHONE.seed }, state);
    assertEquals(await supersededHere(storage, [last]), []);
  });
});

Deno.test("sync warden: a signed withdrawal is the rules'; a forged one leaves the gap to the gap rule", async () => {
  await withBoard(async (storage, folder, state) => {
    const withdrawn = chunkPath(folder, REPLICA_A, LAST);
    // Signed by another device's key, the withdrawal of the last chunk counts for nothing.
    await writeChunk(
      storage,
      folder,
      { replica: REPLICA_A, number: LAST + 1, seed: PHONE.seed, withdrawn: [LAST] },
      state,
    );
    assertEquals(await supersededHere(storage, [withdrawn]), []);
    // The laptop's own later chunk withdrawing it makes its gap withdrawn.
    await writeChunk(
      storage,
      folder,
      { replica: REPLICA_A, number: LAST + 2, seed: LAPTOP.seed, withdrawn: [LAST] },
      state,
    );
    assertEquals(await supersededHere(storage, [withdrawn]), [withdrawn]);
  });
});

Deno.test("sync warden: an unsigned snapshot holds nothing a chunk may be removed for", async () => {
  await withBoard(async (storage, folder) => {
    const opened = await openBoard(storage, folder.split("/").at(-1) ?? "", REPLICA_A);
    const written = present(await opened.store.compact());
    const name = present(written.split("/").at(-1)).replace(".snap", "");
    await storage.remove(`${folder}/snapshots/${name}.${REPLICA_A}.sig`);
    const first = chunkPath(folder, REPLICA_A, 1);
    await storage.remove(first);
    assertEquals(await supersededHere(storage, [first]), []);
  });
});

Deno.test("sync warden: hostile: a path outside the vault path schema is never vouched for", async () => {
  await withBoard(async (storage, folder) => {
    const hostile = [
      "notorious.json",
      `${folder}/doc.json`,
      `${folder}/changes/${REPLICA_A}/../../../notorious.json`,
      `../outside/changes/${REPLICA_A}/000001.chg`,
      `${folder}/changes/${REPLICA_A}/000001.chg/`,
      `${folder}/changes/01JB8Q00000000000000000ΑΑΑ/000001.chg`, // Greek look-alikes
      `${folder}/changes/${REPLICA_A}/1.chg`,
      `blobs/${"a".repeat(64)}`,
      `${folder}/labels/x.label`,
      "<script>alert(1)</script>",
      "",
      ...PROTOTYPE_WORDS,
      ...PROTOTYPE_WORDS.map((word) => `${folder}/changes/${word}/000001.chg`),
    ];
    assertEquals(await supersededHere(storage, hostile), []);
    // A long question of paths that name nothing is answered, and names nothing.
    const many = Array.from(
      { length: 10_000 },
      (_, index) => chunkPath(folder, REPLICA_B, index + 1),
    );
    assertEquals(await supersededHere(storage, many), []);
  });
});

Deno.test("sync warden: a question on the port is answered by id; one that does not read is passed over", async () => {
  await withBoard(async (storage, folder) => {
    // The warden serves one end of a channel; the test asks from the other.
    const channel = new MessageChannel();
    // What the held question named, as the vault worker's answer was given it.
    const asked: string[][] = [];
    serveWarden(channel.port1, {
      storage: () => storage,
      held: (uploads) => {
        asked.push([...uploads]);
        return Promise.resolve([chunkPath(folder, REPLICA_A, 3)]);
      },
    });
    const answers: WardenReply[] = [];
    const heard = new Promise<void>((resolve) => {
      channel.port2.onmessage = (event) => {
        answers.push(event.data);
        if (answers.length === 2) resolve();
      };
    });
    // Two questions that read, then one with paths that are no list and one prototype name.
    channel.port2.postMessage({ type: "warden.superseded", id: 1, paths: [] });
    channel.port2.postMessage({
      type: "warden.held",
      id: 2,
      paths: [chunkPath(folder, REPLICA_A, 4)],
    });
    // A held question with paths that are no list is passed over like any other.
    channel.port2.postMessage({ type: "warden.held", id: 5, paths: "not a list" });
    channel.port2.postMessage({ type: "warden.superseded", id: 3, paths: "not a list" });
    channel.port2.postMessage({ type: "__proto__", id: 4 });
    await heard;
    // Only the two that read are answered, the held question with the held chunk.
    assertEquals(answers.map((answer) => answer.id).sort(), [1, 2]);
    const held = answers.find((answer) => answer.id === 2);
    assert(held?.type === "warden.answer");
    assertEquals(held.paths, [chunkPath(folder, REPLICA_A, 3)]);
    assertEquals(asked, [[chunkPath(folder, REPLICA_A, 4)]]);
    channel.port1.close();
    channel.port2.close();
  });
});

Deno.test("sync warden: a vault that cannot be read is answered as failed, in words that hold no vault text", async () => {
  const channel = new MessageChannel();
  serveWarden(channel.port1, {
    storage: () => {
      throw new IOError({ message: "C:/Users/someone/vault is gone" });
    },
    held: () => Promise.reject(new IOError({ message: "full disk" })),
  });
  const answer = new Promise<WardenReply>((resolve) => {
    channel.port2.onmessage = (event) => resolve(event.data);
  });
  channel.port2.postMessage({ type: "warden.held", id: 7 });
  const failed = await answer;
  assertEquals(failed.type, "warden.failed");
  assert(failed.type === "warden.failed" && !failed.reason.includes("someone"));
  channel.port1.close();
  channel.port2.close();
});
