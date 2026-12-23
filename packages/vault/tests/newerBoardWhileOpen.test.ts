/**
 * @module
 * A board that another device migrates while this one has it open (#1149, ADR-0304): the vault
 * notices at its next check or just before a save, stops writing the board, says so in its health
 * and keeps the edits that arrive afterwards in the crash journal for a build that can write the
 * board; a board that is readable again is named for the core to open afresh, which migrates it
 * again; a vault moved or a schema nobody can read never crashes it or loses an edit.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  Board,
  BOARD_MIGRATIONS,
  BOARD_SCHEMA,
  CrdtDocument,
  documentFromRoots,
  migrateBoard,
  readSchema,
  rootsOfDocument,
} from "@notorious/model";
import { present, removeWithRetry, renameWithRetry } from "#test-kit";
import {
  boardFolder,
  BoardJournal,
  DocumentStore,
  LocalFolderStorage,
  newId,
  SAVE_DELAY_MS,
  VaultService,
  WATCH_BEFORE_SAVE_MS,
} from "../module.ts";
import { newBoard } from "./projectKit.ts";

const OTHER = "01JB8Q00000000000000000BBB";

/**
 * A vault in a temporary folder with a crash journal beside it and one board loaded, closed and
 * removed after `run`. `folder` is the vault's folder and `journal` the journal's.
 */
async function withBoard(
  run: (vault: VaultService, board: string, folder: string, journal: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-newer-" }));
  const folder = join(root, "vault");
  const journal = join(root, "journal");
  const vault = await VaultService.start(folder, newId(), true, journal);
  try {
    const board = present((await newBoard(vault, "Plan")).board);
    await vault.loadBoard(board);
    await run(vault, board, folder, journal);
  } finally {
    await vault.close().catch(() => {});
    await removeWithRetry(root).catch(() => {});
  }
}

/**
 * A change to `board` as the board worker sends it: a note `id` added.
 */
async function note(vault: VaultService, board: string, id: string): Promise<Uint8Array> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  edited.commit();
  return document.exportSince(before);
}

/**
 * What a newer build writes to a board: its schema raised by one, saved as another device's chunk,
 * as a sync provider would bring it into the vault folder. Answers the chunk's path.
 */
async function migratePastUs(folder: string, board: string): Promise<string> {
  const storage = await LocalFolderStorage.open(folder);
  const store = await DocumentStore.open(storage, boardFolder(board), OTHER);
  const next = {
    from: BOARD_SCHEMA,
    describe: "a step of a newer build",
    apply: (root: { map(name: string): { set(key: string, value: string): void } }) =>
      root.map("meta").set("future", "yes"),
  };
  migrateBoard(store.document, [...BOARD_MIGRATIONS, next], BOARD_SCHEMA + 1);
  const saved = await store.save();
  return join(folder, saved ?? "");
}

/**
 * The names of this device's chunks of `board`, sorted.
 */
async function ownChunks(folder: string, board: string): Promise<string[]> {
  const names: string[] = [];
  const changes = join(folder, boardFolder(board), "changes");
  for await (const writer of Deno.readDir(changes)) {
    if (writer.name === OTHER) continue;
    for await (const chunk of Deno.readDir(join(changes, writer.name))) {
      names.push(`${writer.name}/${chunk.name}`);
    }
  }
  return names.sort();
}

/**
 * Waits until the board has been saved or `ms` pass, for a test that needs a timed save to fire.
 */
function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

Deno.test("newer board: the vault notices at its next check, stops writing and keeps later edits in the journal", async () => {
  await withBoard(async (vault, board, folder, journal) => {
    assert(vault.append(board, await note(vault, board, "before")));
    await vault.flush(board);
    const saved = await ownChunks(folder, board);
    assert(saved.length >= 2, "the board and the edit are on disk");
    assertEquals(vault.health().newerBoards, []);
    await migratePastUs(folder, board);
    // The check is what finds it, not an edit.
    const health = await vault.check();
    assertEquals(health.newerBoards, [board]);
    assertEquals(health.saveProblem, null, "a board shut for an update is not a failing save");
    assertEquals(health.skipped, []);
    // An edit that was already on its way is taken in and journaled, not written.
    assert(vault.append(board, await note(vault, board, "late")));
    await wait(SAVE_DELAY_MS + 300);
    await vault.flush(board);
    assertEquals(await ownChunks(folder, board), saved, "no chunk was written after the news");
    assertEquals(vault.health().saveProblem, null);
    const kept = await new BoardJournal(journal).read(board);
    assert(kept.length >= 1, "the late edit waits in the journal");
    // Letting the board go does not hang on edits it may not write, and writes nothing.
    await vault.unload(board);
    assertEquals(await ownChunks(folder, board), saved);
    assertEquals((await new BoardJournal(journal).read(board)).length, kept.length);
  });
});

Deno.test("newer board: a board that turns newer between the last look and a save is not written", async () => {
  await withBoard(async (vault, board, folder) => {
    await wait(WATCH_BEFORE_SAVE_MS + 100);
    const before = await ownChunks(folder, board);
    await migratePastUs(folder, board);
    vault.append(board, await note(vault, board, "inflight"));
    // No health check has run since the newer chunk arrived: the save itself looks first. The
    // edit it was asked to save was made before the news, so it is saved, once.
    await vault.flush(board);
    assertEquals(vault.health().newerBoards, [board]);
    assertEquals(vault.health().saveProblem, null);
    const after = await ownChunks(folder, board);
    assertEquals(after.length, before.length + 1, "the edit made before the news is saved");
    // The next edit is not.
    vault.append(board, await note(vault, board, "later"));
    await vault.flush(board);
    assertEquals(await ownChunks(folder, board), after);
  });
});

Deno.test("newer board: edits made before the news are saved first, so none is lost", async () => {
  await withBoard(async (vault, board, folder) => {
    vault.append(board, await note(vault, board, "mine"));
    await migratePastUs(folder, board);
    await vault.check();
    assertEquals(vault.health().newerBoards, [board]);
    const files = await LocalFolderStorage.open(folder);
    const store = await DocumentStore.open(files, boardFolder(board), OTHER);
    const blocks = rootsOfDocument(store.document)["blocks"];
    assert(
      typeof blocks === "object" && blocks !== null && Object.hasOwn(blocks, "mine"),
      "the edit reached the disk before the board was shut",
    );
  });
});

Deno.test("newer board: once the newer chunks are gone the board is named for the core to open afresh, and migrates again", async () => {
  await withBoard(async (vault, board, folder) => {
    const chunk = await migratePastUs(folder, board);
    assertEquals((await vault.check()).newerBoards, [board]);
    vault.append(board, await note(vault, board, "meanwhile"));
    // The newer device's chunk is gone (a sync took it back, or the folder was restored).
    await Deno.remove(chunk);
    const health = await vault.check();
    assertEquals(health.newerBoards, [], "it may be written again");
    assertEquals(health.reopen, [board], "and the core is asked to open it afresh");
    // The core lets it go; what it held is saved, and the name is cleared.
    await vault.unload(board);
    assertEquals(vault.health().reopen, []);
    const state = CrdtDocument.create();
    state.import(await vault.loadBoard(board));
    assertEquals(readSchema(state), BOARD_SCHEMA, "opened afresh, it is at this build's schema");
    assert(Board.open(state).hasBlock("meanwhile"), "the edit made while it was shut is in it");
  });
});

Deno.test("newer board: a board that turns newer again before the core acts is no longer named for reopening", async () => {
  await withBoard(async (vault, board, folder) => {
    const chunk = await migratePastUs(folder, board);
    await vault.check();
    await Deno.remove(chunk);
    assertEquals((await vault.check()).reopen, [board]);
    await migratePastUs(folder, board);
    const health = await vault.check();
    assertEquals(health.newerBoards, [board]);
    assertEquals(health.reopen, []);
  });
});

Deno.test("newer board: a vault moved away is not a newer board, and a check does not throw", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-newer-" }));
  const folder = join(root, "vault");
  const vault = await VaultService.start(folder, newId(), true);
  try {
    const board = present((await newBoard(vault, "Plan")).board);
    await vault.loadBoard(board);
    const away = join(root, "away");
    await renameWithRetry(folder, away);
    const health = await vault.check();
    assertEquals(health.reach, "moved");
    assertEquals(health.newerBoards, []);
    // Back in place, it carries on as before.
    await renameWithRetry(away, folder);
    const back = await vault.check();
    assertEquals(back.reach, "ok");
    assertEquals(back.newerBoards, []);
  } finally {
    await vault.close().catch(() => {});
    await removeWithRetry(root).catch(() => {});
  }
});

Deno.test("newer board: a schema nobody can read keeps the board writable and is listed as skipped", async () => {
  await withBoard(async (vault, board, folder) => {
    const files = await LocalFolderStorage.open(folder);
    const store = await DocumentStore.open(files, boardFolder(board), OTHER);
    // Enough filler comes first that the number is written after more operations than this
    // board has seen, so it wins the merge.
    const filler: Record<string, { kind: string }> = {};
    for (let at = 0; at < 3_000; at++) filler[`filler${at}`] = { kind: "note" };
    store.document.import(
      documentFromRoots({ blocks: filler, meta: { kind: "board", schema: "forty" } })
        .exportSnapshot(),
    );
    await store.save();
    const health = await vault.check();
    assertEquals(health.newerBoards, [], "this is not a board to update for");
    assertEquals(health.skipped.map((file) => file.problem), ["unreadable_schema"]);
    const before = await ownChunks(folder, board);
    vault.append(board, await note(vault, board, "stillmine"));
    await vault.flush(board);
    assertEquals((await ownChunks(folder, board)).length, before.length + 1, "it still saves");
    assertEquals(vault.health().saveProblem, null);
  });
});

Deno.test("newer board: carried edits are refused by a board shut to writes, never dropped in silence", async () => {
  await withBoard(async (vault, board, folder) => {
    await migratePastUs(folder, board);
    await vault.check();
    const update = await note(vault, board, "carried");
    await assertRejects(() => vault.merge({ board, update }), Error, "newer Notorious");
  });
});
