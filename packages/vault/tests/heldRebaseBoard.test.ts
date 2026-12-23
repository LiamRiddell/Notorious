/**
 * A board's held edits rebased after the update (ADR-0449 section 4, #2449): a phone on an older
 * tables plugin moves a table block offline, the chunk is held; once the phone runs the floor, the
 * vault writes one chunk that withdraws it, the held file goes, and the laptop reads the move with
 * its own later edits intact. Until the update nothing is touched; a text the vault changed comes
 * across as a conflict copy, a note beside the original (#2450).
 */
import "#every-plugin-model";
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { Board } from "@notorious/model";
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
import { HeldChunks } from "../src/heldChunks.ts";
import { heldAmong } from "../src/heldPolicy.ts";
import { vaultFloors } from "../src/vaultDevices.ts";

function device(replica: string, fill: number, tables: number): DeviceIdentity {
  return {
    replica,
    seed: new Uint8Array(32).fill(fill),
    name: `Device ${fill}`,
    plugins: { tables },
  };
}

const LAPTOP = device("01JB8Q00000000000000000AAA", 1, 3);
const PHONE_OLD = device("01JB8Q00000000000000000BBB", 2, 1);
const PHONE_UPDATED = device("01JB8Q00000000000000000BBB", 2, 3);

interface Scene {
  readonly updatedPhone: () => Promise<VaultStorage>;
  readonly oldPhone: VaultStorage;
  readonly laptop: VaultStorage;
  readonly held: HeldChunks;
  readonly folder: string;
  readonly heldPath: string;
}

/**
 * A vault whose tables floor is 3: the phone made a board with a note and a table block, which the
 * laptop read and edited (a note's text, and a move of the note), and the phone, offline and on tables
 * 1, moved the table block: that chunk is held. `run` gets the scene before the phone updates.
 */
async function inScene(
  run: (scene: Scene) => Promise<void>,
  options: { readonly laptopEditsNoteText?: boolean } = {},
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-board-rebase-" }));
  try {
    const vault = join(root, "vault");
    const { storage: laptop } = await createVault(vault, new Date(), null, null, LAPTOP);
    await vaultFloors(laptop);
    const { storage: oldPhone } = await openVault(vault, null, PHONE_OLD);
    const owner = present(trustOf(laptop));
    await owner.refresh();
    const joined = present(owner.ledger.device(PHONE_OLD.replica));
    await owner.admit(PHONE_OLD.replica, joined.key, "member");
    await present(trustOf(oldPhone)).refresh();
    const { id, store: made, board } = await createBoard(oldPhone, PHONE_OLD.replica);
    board.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 300, h: 200 });
    board.insertText("n", 0, "plan");
    board.addBlock({ id: "t", kind: "table", x: 400, y: 0, w: 300, h: 200 });
    board.commit("start");
    await made.save();
    const folder = `docs/${id}`;
    // The laptop reads the board and moves the note: its chunk is the vault's later state.
    const there = await DocumentStore.open(laptop, folder, LAPTOP.replica);
    const laptopBoard = Board.open(there.document);
    laptopBoard.moveBlock("n", 20, 20);
    laptopBoard.commit("laptop");
    await there.save();
    // The phone, offline, moves the table block: held, since tables is below the floor.
    const offline = await DocumentStore.open(oldPhone, folder, PHONE_OLD.replica);
    const before = offline.nextChunk;
    const mine = Board.open(offline.document);
    mine.moveBlock("t", 500, 60);
    if (options.laptopEditsNoteText === true) mine.insertText("n", 4, " held");
    mine.commit("offline");
    await offline.save();
    if (options.laptopEditsNoteText === true) {
      // The laptop, which has not seen the held chunk, edits the same text after the base.
      laptopBoard.insertText("n", 4, " vault");
      laptopBoard.commit("laptop text");
      await there.save();
    }
    const heldPath = `${folder}/changes/${PHONE_OLD.replica}/${chunkName(before)}`;
    const held = new HeldChunks(PHONE_OLD.replica);
    assertEquals(await heldAmong({ storage: oldPhone, held }, [heldPath]), [heldPath]);
    await run({
      oldPhone,
      updatedPhone: async () => {
        const { storage } = await openVault(vault, null, PHONE_UPDATED);
        await present(trustOf(storage)).refresh();
        return storage;
      },
      laptop,
      held,
      folder,
      heldPath,
    });
  } finally {
    await removeWithRetry(root);
  }
}

async function ownChunks(storage: VaultStorage, folder: string, replica: string) {
  return (await storage.list(`${folder}/changes/${replica}`)).map((entry) => entry.name).sort();
}

Deno.test("held board rebase: after the update the held move joins the vault's state in one chunk that withdraws it", async () => {
  await inScene(async ({ updatedPhone, laptop, held, folder, heldPath }) => {
    const phone = await updatedPhone();
    await vaultFloors(phone, held);
    assertEquals(await held.paths(), []);
    // The held file is gone and a chunk after its number takes its place.
    const names = await ownChunks(phone, folder, PHONE_OLD.replica);
    assertEquals(names.includes(heldPath.split("/").at(-1) ?? ""), false);
    assertEquals(names.length, 3);
    const seen = await DocumentStore.open(laptop, folder, LAPTOP.replica);
    assertEquals(seen.skipped.length, 0);
    const board = Board.open(seen.document);
    assertEquals(board.block("t")?.x, 500, "the phone's held move reached the vault");
    assertEquals(board.block("n")?.x, 20, "the laptop's own move stayed");
  });
});

Deno.test("held board rebase: before the update nothing is touched", async () => {
  await inScene(async ({ oldPhone, held, folder, heldPath }) => {
    const before = await ownChunks(oldPhone, folder, PHONE_OLD.replica);
    await vaultFloors(oldPhone, held);
    assertEquals(await held.paths(), [heldPath]);
    assertEquals(await ownChunks(oldPhone, folder, PHONE_OLD.replica), before);
  });
});

Deno.test("held board rebase: a note's text the vault changed comes across as a conflict copy beside the note", async () => {
  await inScene(async ({ updatedPhone, laptop, held, folder }) => {
    const phone = await updatedPhone();
    await vaultFloors(phone, held);
    assertEquals(await held.paths(), []);
    const seen = await DocumentStore.open(laptop, folder, LAPTOP.replica);
    assertEquals(seen.skipped.length, 0);
    const board = Board.open(seen.document);
    // The vault's text stays, the phone's own text is a note beside it, and the move came across.
    assertEquals(board.block("n")?.text, "plan vault");
    assertEquals(board.block("n-copy1")?.text, "plan held");
    assertEquals(board.block("t")?.x, 500);
  }, { laptopEditsNoteText: true });
});
