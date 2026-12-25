/**
 * @module
 * A six-note board made through a core, and its history thinned on disk as a compaction thins it
 * (ADR-0064), for the tests that open such a board again.
 */
import { assert, assertEquals } from "@std/assert";
import {
  boardFolder,
  buildArchivePiece,
  DocumentStore,
  encodeSnapshot,
  type MemoryAppState,
  newId,
  openVault,
  trustOf,
  writeArchivePiece,
} from "@notorious/vault";
import { coreDevice } from "#vault-devices";
import { AppCore, type AppCoreOptions } from "../module.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * Thins a board on disk as compaction will: the archive of its first `cut` changes, then a
 * snapshot of the board holding its history only after them, covering every chunk.
 */
export async function thinOnDisk(
  folder: string,
  board: string,
  cut: number,
  appState: MemoryAppState,
): Promise<void> {
  // As the core's own device, so the snapshot carries a signature the core's ledger accepts.
  const device = await coreDevice(appState, folder);
  const { storage } = await openVault(folder, null, device);
  const store = await DocumentStore.open(storage, boardFolder(board), device.replica);
  const piece = buildArchivePiece(store.document.exportSnapshot(), cut);
  await writeArchivePiece(storage, store.folder, piece);
  const snapshot = await encodeSnapshot(
    store.coverage(),
    store.document.exportThinnedSnapshot(piece.to),
  );
  await storage.create(`${store.folder}/snapshots/${snapshot.name}`, snapshot.bytes);
  await trustOf(storage)?.signSnapshot(store.folder, snapshot.name);
  // The board now opens thinned, as the vault worker will open it.
  const thinned = await DocumentStore.open(storage, boardFolder(board), device.replica);
  assertEquals(thinned.document.historyStart(), piece.to);
  assert(Object.keys(piece.to).length > 0);
}

/**
 * A vault holding a six-note board, one change a note, made through a core that is then closed;
 * with what `look` saw of the board before the core closed.
 */
export async function sixNotes<Seen>(
  options: AppCoreOptions,
  location: string,
  look: (core: AppCore, board: string) => Promise<Seen>,
): Promise<{ folder: string; board: string; seen: Seen }> {
  const core = await AppCore.start(options, () => newId());
  try {
    const created = await core.createVault("Thinned", location);
    const folder = created.vault?.path ?? "";
    const board = (await boardInProject(core, "Plan")).board ?? "";
    for (let index = 0; index < 6; index++) {
      const block = { id: `n${index}`, kind: "note", x: index, y: 0, w: 320, h: 120 };
      const add = [{ command: "board.block.add", input: { block } }];
      assert((await core.run(board, add, null)).ok);
    }
    return { folder, board, seen: await look(core, board) };
  } finally {
    await core.close();
  }
}
