/**
 * @module
 * Replay of a thinned board through the Core API (ADR-0064, #352): the vault worker hands the
 * history worker the board's kept changes and the archive of what came before its cut, so a
 * page replays every change, and the board from the cut on, as it would on the whole history.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { REPLAY_FRAME, REPLAY_SESSION, REPLAY_TIMELINE } from "@notorious/protocol";
import {
  boardFolder,
  buildArchivePiece,
  DocumentStore,
  encodeSnapshot,
  MemoryAppState,
  newId,
  openVault,
  trustOf,
  writeArchivePiece,
} from "@notorious/vault";
import { coreDevice } from "#vault-devices";
import { AppCore } from "../src/appCore.ts";
import { type AppCoreOptions } from "../src/appCoreOptions.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, cursorNow, follow, nextEvent } from "../testing.ts";
import { removeWithRetry } from "#test-kit";

/**
 * Thins a board on disk as compaction will: the archive of its first `cut` changes, then a
 * snapshot of the board holding its history only after them, covering every chunk.
 */
async function thinOnDisk(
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
 * The replay of `board` through a page: how many changes it holds, every timeline entry's
 * author, and the blocks of its last frame.
 */
async function replayOf(core: AppCore, board: string) {
  const bridge = new PageBridge(core);
  try {
    // Open it and read the whole timeline.
    const replay = REPLAY_SESSION.read(await ask(bridge, { type: "replay.open", board }), "r");
    const page = REPLAY_TIMELINE.read(
      await ask(bridge, {
        type: "replay.timeline",
        session: replay.session,
        from: 0,
        limit: 1_000,
        author: null,
      }),
      "timeline",
    );
    // Then seek to the last change and take its frame from the replay's topic.
    await follow(bridge, `replay/${replay.session}`);
    const before = await cursorNow(bridge);
    await ask(bridge, {
      type: "replay.seek",
      session: replay.session,
      at: { index: replay.changes - 1 },
    });
    const frame = REPLAY_FRAME.read((await nextEvent(bridge, before, "replay.frame")).data, "f");
    return {
      changes: replay.changes,
      authors: page.entries.map((entry) => entry.author?.kind ?? null),
      blocks: frame.blocks.map((block) => block.id).sort(),
    };
  } finally {
    bridge.close();
  }
}

/**
 * A vault holding a six-note board, one change a note, made through a core that is then
 * closed; with the board's replay as it was before anything was thinned.
 */
async function sixNotes(options: AppCoreOptions, location: string) {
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
    return { folder, board, whole: await replayOf(core, board) };
  } finally {
    await core.close();
  }
}

/**
 * The replay of a six-note board before and after it is thinned at its first four changes,
 * with its archive removed first when `dropArchive` is set (a piece not synced yet).
 */
async function beforeAndAfter(dropArchive: boolean) {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-thinned-" }));
  const location = join(root, "Documents");
  const options = { appState: new MemoryAppState(), person: "Sam", defaultLocation: location };
  try {
    // Make the board, thin it on disk while no core holds it, then open it again.
    const { folder, board, whole } = await sixNotes(options, location);
    await thinOnDisk(folder, board, 4, options.appState);
    if (dropArchive) {
      await removeWithRetry(join(folder, boardFolder(board), "history"));
    }
    const again = await AppCore.start(options, () => newId());
    try {
      assertEquals(await again.reopenLast(), true);
      return { whole, thinned: await replayOf(again, board) };
    } finally {
      await again.close();
    }
  } finally {
    await removeWithRetry(root);
  }
}

Deno.test("replay through the core: a thinned board replays every change from its archive", async () => {
  const { whole, thinned } = await beforeAndAfter(false);
  // Every change is still a step, with its author, and the last frame is the board.
  assertEquals(thinned, whole);
  assertEquals(thinned.blocks.length, 6);
});

Deno.test("replay through the core: without its archive a thinned board replays from the cut", async () => {
  const { whole, thinned } = await beforeAndAfter(true);
  // The first four changes are one step, the board at the cut; the last frame is the board.
  assertEquals(thinned.changes, whole.changes - 4 + 1);
  assertEquals(thinned.authors.slice(1), whole.authors.slice(4));
  assertEquals(thinned.blocks, whole.blocks);
});
