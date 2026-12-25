/**
 * A note told done is always in the crash journal or a chunk (#4342, ADR-0317). Each test forces
 * one order the disk, another program or a worker being replaced can bring about, by holding a
 * single file operation at the moment that matters, and then reads the files alone: the vault
 * closing or saving while a board still opens, a journal another program holds, a journal that can be
 * read again while a save is on its way to the disk or while its clear waits its turn, a journal that
 * builds on a chunk a sync has not brought back, a replaced worker that is still emptying the
 * journal, and a move between the two reads of an opening.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, present, removeWithRetry, renameWithRetry } from "#test-kit";
import {
  Board,
  BOARD_MIGRATIONS,
  BOARD_SCHEMA,
  CrdtDocument,
  migrateBoard,
} from "@notorious/model";
import { adoptWorkerLife, forgetWorkerLife, lifeMessage, newWorkerLife } from "@notorious/protocol";
import { fallbackWhenExpected, InvalidOperationError } from "@notorious/validation/errors";
import { ownField } from "@notorious/validation";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  boardFolder,
  BoardJournal,
  decodeRecords,
  DocumentStore,
  handleVaultMessage,
  JOURNAL_SUFFIX,
  LocalFolderStorage,
  newId,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";
import { withHeldChunks } from "./heldChunkKit.ts";
import { newBoard } from "./projectKit.ts";

/**
 * A vault as a crash left it: one board whose note `first` was told done and is in its journal
 * alone.
 */
interface CrashedVault {
  readonly folder: string;
  readonly journalFolder: string;
  readonly board: string;
  readonly replica: string;
}

/**
 * A change adding note `id` to the board, as the board worker sends one.
 */
async function noteChange(vault: VaultService, board: string, id: string): Promise<Uint8Array> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  edited.commit();
  return document.exportSince(before);
}

/**
 * Leaves a vault as a crash right after `first` was told done leaves it, and removes it after
 * `body`. What the tests make fail on purpose is logged, and kept off the terminal.
 */
async function afterCrash(body: (vault: CrashedVault) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-never-lost-" }));
  const folder = join(root, "vault");
  const journalFolder = join(root, "journal");
  const replica = newId();
  const restoreLog = routeErrorLog(() => {});
  try {
    const setup = await VaultService.start(folder, replica, true, journalFolder);
    const board = present((await newBoard(setup, "Budget")).board);
    const change = await noteChange(setup, board, "first");
    await setup.close();
    assert(await new BoardJournal(journalFolder).append(board, change));
    await body({ folder, journalFolder, board, replica });
  } finally {
    restoreLog();
    await removeWithRetry(root);
  }
}

/**
 * The file system's own read, for looking at the disk while a test holds the vault's reads.
 */
const readFile = Deno.readFile;

/**
 * Where each note is on the disk, read with no worker's help: the journal first, then the chunks.
 */
async function onDisk(vault: CrashedVault): Promise<{ chunks: string[]; journal: string[] }> {
  const path = join(vault.journalFolder, `${vault.board}${JOURNAL_SUFFIX}`);
  const bytes = await readFile(path).catch((error) =>
    fallbackWhenExpected(error, new Uint8Array(), Deno.errors.NotFound)
  );
  const storage = await LocalFolderStorage.open(vault.folder);
  const store = await DocumentStore.open(storage, boardFolder(vault.board), newId());
  const chunks = [...Board.open(store.document).blockIds()].sort();
  for (const record of decodeRecords(bytes)) store.document.import(record);
  const all = [...Board.open(store.document).blockIds()].sort();
  return { chunks, journal: all.filter((id) => !chunks.includes(id)) };
}

/**
 * The notes a fresh start of the vault shows on its board.
 */
async function notesAfterStart(vault: CrashedVault): Promise<string[]> {
  const again = await VaultService.start(vault.folder, vault.replica, false, vault.journalFolder);
  try {
    return notesIn(await again.loadBoard(vault.board));
  } finally {
    await again.close();
  }
}

/**
 * The notes in a board's state.
 */
function notesIn(state: Uint8Array): string[] {
  const document = CrdtDocument.create();
  document.import(state);
  return [...Board.open(document).blockIds()].sort();
}

/**
 * Runs `body` with every read of a crash journal going through `read`, which is given the read
 * itself.
 */
async function withJournalReads(
  read: (real: () => Promise<Uint8Array<ArrayBuffer>>) => Promise<Uint8Array<ArrayBuffer>>,
  body: () => Promise<void>,
): Promise<void> {
  Deno.readFile = (path, options) => {
    const through = () => readFile(path, options);
    return String(path).endsWith(JOURNAL_SUFFIX) ? read(through) : through();
  };
  try {
    await body();
  } finally {
    Deno.readFile = readFile;
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

Deno.test("never lost: a vault closed, or a board saved, while the board still opens keeps the note", async () => {
  for (const act of ["close", "flush", "retry"] as const) {
    await afterCrash(async (crashed) => {
      const { folder, journalFolder, board, replica } = crashed;
      const vault = await VaultService.start(folder, replica, false, journalFolder);
      let reached = () => {};
      const reading = new Promise<void>((resolve) => (reached = resolve));
      await withJournalReads(async (real) => {
        const bytes = await real();
        reached();
        // Long enough for the close to have saved every board it knows and emptied its journal.
        await pause(150);
        return bytes;
      }, async () => {
        const opening = vault.loadBoard(board);
        opening.catch(() => {});
        await reading;
        if (act === "close") await vault.close();
        else if (act === "flush") await vault.flush(board);
        else await vault.retrySaves();
        // The worker could end right here: the files alone must hold the note.
        const held = await onDisk(crashed);
        assertEquals([...held.chunks, ...held.journal], ["first"], act);
        // A board still opening as the vault closes is not opened, so nothing writes to it after.
        if (act === "close") await assertRejects(() => opening, InvalidOperationError, "closed");
        else await opening;
      });
      if (act !== "close") await vault.close();
      assertEquals(await notesAfterStart(crashed), ["first"], act);
    });
  }
});

Deno.test("never lost: a journal another program holds as the board opens is not emptied, and comes back", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    let held = true;
    await withJournalReads(
      (real) => held ? Promise.reject(new Deno.errors.PermissionDenied("in use")) : real(),
      async () => {
        assertEquals(notesIn(await vault.loadBoard(board)), [], "the board opens without it");
        const opened = vault.health();
        assertEquals(
          [opened.journalUnread, opened.saveProblem],
          [true, null],
          "the health says so",
        );
        // Edits go on and are saved; no save empties a journal nobody read.
        vault.append(board, await noteChange(vault, board, "second"));
        assertEquals(await vault.whenKept(board), false, "a batch it cannot journal is not kept");
        await vault.flush(board);
        assertEquals(await onDisk(crashed), { chunks: ["second"], journal: ["first"] });
        assertEquals(vault.health().saveProblem, null, "every save went through all the same");
        // The other program lets go: the next look reads the journal, the open board takes the note
        // in, and the board worker is handed what its copy lacks and nothing else.
        held = false;
        // The vault saves by itself half a second after a batch. Held until the looks are over, so the
        // journal is read as it is before that save on a slow machine too.
        await withHeldChunks(async () => {
          vault.append(board, await noteChange(vault, board, "third"));
          assertEquals(await vault.whenKept(board), true);
          const state = await vault.loadBoard(board);
          const handed: Uint8Array[] = [];
          const stop = vault.onTakenIn((taken, update) => {
            assertEquals(taken, board);
            handed.push(update);
          });
          const looked = await vault.check();
          assertEquals([looked.journalUnread, looked.saveProblem], [undefined, null]);
          assertEquals(looked.reopen, [], "nobody is let go of for it");
          assertEquals(notesIn(await vault.loadBoard(board)), ["first", "second", "third"]);
          assertEquals(handed.length, 1);
          const worker = CrdtDocument.create();
          worker.import(state);
          for (const update of handed) worker.import(update);
          assertEquals([...Board.open(worker).blockIds()].sort(), ["first", "second", "third"]);
          // Until a chunk holds it the journal does, and the next look finds nothing more to do.
          assertEquals(await onDisk(crashed), { chunks: ["second"], journal: ["first", "third"] });
          await vault.check();
          assertEquals(handed.length, 1, "it is handed over once");
          stop();
        });
        await vault.flush(board);
        assertEquals(await onDisk(crashed), { chunks: ["first", "second", "third"], journal: [] });
      },
    );
    await vault.close();
  });
});

Deno.test("never lost: adversarial: a journal that can never be read stops nothing and is left where it is", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    await withJournalReads(() => Promise.reject(new Deno.errors.Busy("in use")), async () => {
      await vault.loadBoard(board);
      vault.append(board, await noteChange(vault, board, "second"));
      for (let look = 0; look < 3; look++) await vault.check();
      await vault.unload(board);
      assertEquals(vault.health().journalUnread, undefined, "no open board lacks its journal now");
      await vault.close();
    });
    // The next start can read it, and has both.
    assertEquals(await onDisk(crashed), { chunks: ["second"], journal: ["first"] });
    assertEquals(await notesAfterStart(crashed), ["first", "second"]);
  });
});

Deno.test("never lost: a journal that can be read again while a save is under way keeps its note", async () => {
  // The health check looks before the save begins, while the save's chunk is on its way, or has read
  // the journal only as the save waits to empty it.
  for (const looks of ["before", "during", "after"] as const) {
    await afterCrash(async (crashed) => {
      const { folder, journalFolder, board, replica } = crashed;
      const vault = await VaultService.start(folder, replica, false, journalFolder);
      await withJournalReads(
        () => Promise.reject(new Deno.errors.PermissionDenied("in use")),
        async () => void await vault.loadBoard(board),
      );
      await withHeldChunks(async ({ reached, letGo }) => {
        const second = await noteChange(vault, board, "second");
        vault.append(board, second);
        // Half a second after a batch the vault saves of its own. Before the look that save may come
        // first on a busy machine, which ends the same, so no chunk is held then. The other two ask
        // for theirs in the same turn as the batch, so the save under way is always this one.
        const going = looks === "before" ? setInterval(letGo, 10) : undefined;
        if (looks === "before") await vault.check();
        const saving = vault.flush(board);
        assertEquals(await vault.whenKept(board), true, "the writer is told done");
        await reached;
        if (looks === "during") {
          await vault.check();
          letGo();
        }
        if (looks === "after") {
          const [read, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
          await withJournalReads(async (real) => {
            const bytes = await real();
            read.resolve();
            await goOn.promise;
            return bytes;
          }, async () => {
            const looking = vault.check();
            await read.promise;
            letGo();
            // The chunk is on the disk, and emptying the journal waits behind the reading.
            await eventually(async () => {
              const { chunks } = await onDisk(crashed);
              return chunks.length > 0 || null;
            }, "the chunk to be written");
            await pause(20);
            goOn.resolve();
            await looking;
          });
        }
        await saving.finally(() => clearInterval(going));
        // The app could end right here, with nothing in this worker's memory kept: every later save
        // is held back.
        const both = { chunks: ["first", "second"], journal: [] };
        const apart = { chunks: ["second"], journal: ["first"] };
        assertEquals(await onDisk(crashed), looks === "before" ? both : apart, looks);
      });
      await vault.close();
      assertEquals(await notesAfterStart(crashed), ["first", "second"], looks);
    });
  }
});

Deno.test("never lost: the board worker is handed on its port what was in a held journal", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    const state = new VaultWorkerState();
    state.service = await VaultService.start(folder, replica, false, journalFolder);
    // The board worker's end of the port, and its own copy of the board.
    const channel = new MessageChannel();
    const worker = CrdtDocument.create();
    const handed = Promise.withResolvers<unknown>();
    channel.port2.onmessage = (event) => handed.resolve(ownField(event.data, "lacked"));
    try {
      await withJournalReads(
        () => Promise.reject(new Deno.errors.PermissionDenied("in use")),
        async () => {
          const reply = await new Promise<VaultReply>((resolve) => {
            const load = { type: "vault.board.load", id: 1, board };
            assert(handleVaultMessage(state, load, [channel.port1], resolve));
          });
          const loaded = ownField(ownField(reply, "value"), "state");
          assert(loaded instanceof Uint8Array);
          worker.import(loaded);
        },
      );
      assertEquals([...Board.open(worker).blockIds()], []);
      // The journal can be read now, and nobody asked for the board again.
      const looked = await state.vault().check();
      const lacked = await handed.promise;
      assert(lacked instanceof Uint8Array);
      worker.import(lacked);
      assertEquals([...Board.open(worker).blockIds()], ["first"]);
      // The file is read, and still the person is told that edits wait until the board has them.
      const waits = () => state.vault().health().journalUnread ?? false;
      assertEquals([looked.journalUnread, waits()], [true, true]);
      for (const junk of [{ lacking: "false" }, { lacking: 0 }, { lacking: null }, "lacking"]) {
        channel.port2.postMessage(junk);
      }
      channel.port2.postMessage({ lacking: true });
      channel.port2.postMessage({ fenced: 1 });
      await pause(50);
      assertEquals(waits(), true);
      channel.port2.postMessage({ lacking: false });
      await eventually(() => !waits(), "the vault to hear that the board has them");
      // A board worker that failed while it lacked something says nothing more: its port ends.
      channel.port2.postMessage({ lacking: true });
      await eventually(waits, "the vault to hear that the board lacks something");
      const retiring = { type: "vault.board.retire", id: 2, board };
      assert(handleVaultMessage(state, retiring, [], () => {}));
      assertEquals(waits(), false);
    } finally {
      channel.port2.close();
      await state.service.close();
    }
  });
});

Deno.test("never lost: adversarial: a newer build's journal never shuts the open board it comes back to", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    // Notorious went back a version: the journal also holds what the newer one made of the board.
    const newer = CrdtDocument.create();
    const setup = await VaultService.start(folder, replica, false, null);
    newer.import(await setup.loadBoard(board));
    await setup.close();
    const before = newer.version();
    const next = { from: BOARD_SCHEMA, describe: "a step of a newer build", apply: () => {} };
    migrateBoard(newer, [...BOARD_MIGRATIONS, next], BOARD_SCHEMA + 1);
    const migrated = newer.exportSince(before);
    await new BoardJournal(journalFolder).append(board, migrated);
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    await withJournalReads(
      () => Promise.reject(new Deno.errors.PermissionDenied("in use")),
      async () => void await vault.loadBoard(board),
    );
    await vault.check();
    assertEquals(notesIn(await vault.loadBoard(board)), ["first"], "the rest of it comes in");
    await vault.flush(board);
    assertEquals(await new BoardJournal(journalFolder).read(board), [migrated], "and it waits");
    await vault.close();
  });
});

Deno.test("never lost: a note that arrives while a save is under way stays in the journal", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    await withHeldChunks(async ({ reached, letGo }) => {
      const second = await noteChange(vault, board, "second");
      const saving = vault.flush(board);
      await reached;
      vault.append(board, second);
      assert(await vault.whenKept(board), "the writer is told done");
      letGo();
      await saving;
      assertEquals(await onDisk(crashed), { chunks: ["first"], journal: ["second"] });
    });
    await vault.close();
    assertEquals(await onDisk(crashed), { chunks: ["first", "second"], journal: [] });
  });
});

Deno.test("never lost: a journal waits while its vault can't be reached, and comes in once it can", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    await withJournalReads(
      () => Promise.reject(new Deno.errors.PermissionDenied("in use")),
      async () => void await vault.loadBoard(board),
    );
    await renameWithRetry(folder, `${folder} moved`);
    const gone = await vault.check();
    assertEquals([gone.reach, gone.journalUnread], ["moved", true]);
    assertEquals(notesIn(await vault.loadBoard(board)), [], "it has nowhere to be saved to");
    await renameWithRetry(`${folder} moved`, folder);
    assertEquals((await vault.check()).journalUnread, undefined);
    assertEquals(notesIn(await vault.loadBoard(board)), ["first"]);
    await vault.close();
    assertEquals(await notesAfterStart(crashed), ["first"]);
  });
});

Deno.test("never lost: a journal the board turns out to hold already asks for nothing", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    // The crash came between the chunk and the removal: the note is in both.
    const bytes = await readFile(join(journalFolder, `${board}${JOURNAL_SUFFIX}`));
    assertEquals(await notesAfterStart(crashed), ["first"]);
    await Deno.writeFile(join(journalFolder, `${board}${JOURNAL_SUFFIX}`), bytes);
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    await withJournalReads(
      () => Promise.reject(new Deno.errors.PermissionDenied("in use")),
      async () => void await vault.loadBoard(board),
    );
    let handed = 0;
    vault.onTakenIn(() => handed++);
    const { journalUnread } = await vault.check();
    assertEquals([journalUnread, handed], [undefined, 0], "the board worker is handed nothing");
    await vault.close();
    assertEquals(await onDisk(crashed), { chunks: ["first"], journal: [] });
  });
});

Deno.test("never lost: a note built on a chunk that is not here yet waits in the journal", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    // Another device's chunk holds `first`. `second` was made here on a board that shows it, and
    // only the journal has it.
    const setup = await VaultService.start(folder, replica, false, journalFolder);
    const document = CrdtDocument.create();
    document.import(await setup.loadBoard(board));
    await setup.close();
    const before = document.version();
    const edited = Board.open(document);
    edited.addBlock({ id: "second", kind: "note", x: 0, y: 0, w: 200, h: 100 });
    edited.commit();
    await new BoardJournal(journalFolder).append(board, document.exportSince(before));
    // A sync has not brought the chunk holding `first` back yet.
    const changes = join(folder, "docs", board, "changes", replica);
    const last = [...Deno.readDirSync(changes)].map((entry) => entry.name).sort().at(-1) ?? "";
    const chunk = await readFile(join(changes, last));
    await Deno.remove(join(changes, last));
    const here = newId();
    const vault = await VaultService.start(folder, here, false, journalFolder);
    try {
      assertEquals(notesIn(await vault.loadBoard(board)), [], "it can't be placed");
      // Edits go on: each is told done and saved, and the journal is left with the note alone.
      for (const id of ["third", "fourth"]) {
        vault.append(board, await noteChange(vault, board, id));
        assert(await vault.whenKept(board));
        await vault.flush(board);
        assertEquals((await new BoardJournal(journalFolder).read(board)).length, 1, id);
      }
      assertEquals(vault.health().saveProblem, null);
    } finally {
      await vault.close();
    }
    // The sync brings the chunk back: the note shows, and leaves the journal.
    await Deno.writeFile(join(changes, last), chunk);
    assertEquals(await notesAfterStart({ ...crashed, replica: here }), [
      "first",
      "fourth",
      "second",
      "third",
    ]);
    assertEquals(await new BoardJournal(journalFolder).read(board), []);
  });
});

Deno.test("never lost: a journal Windows won't replace for a moment never makes the vault read-only", async () => {
  await afterCrash(async ({ folder, journalFolder, board, replica }) => {
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    const { rename } = Deno;
    try {
      // The journal keeps a note built on an edit no file holds, so a save writes the file anew.
      const document = CrdtDocument.create();
      document.import(await vault.loadBoard(board));
      const edited = Board.open(document);
      edited.addBlock({ id: "gone", kind: "note", x: 0, y: 0, w: 200, h: 100 });
      edited.commit();
      const before = document.version();
      edited.addBlock({ id: "waits", kind: "note", x: 0, y: 0, w: 200, h: 100 });
      edited.commit();
      await vault.close();
      await new BoardJournal(journalFolder).append(board, document.exportSince(before));
      const again = await VaultService.start(folder, replica, false, journalFolder);
      try {
        await again.loadBoard(board);
        // Another program has the file open as the save would move the new one over it.
        Deno.rename = (from, to) =>
          String(to).startsWith(journalFolder)
            ? Promise.reject(new Deno.errors.PermissionDenied("Access is denied. (os error 5)"))
            : rename(from, to);
        again.append(board, await noteChange(again, board, "second"));
        await again.flush(board);
        const { saveProblem, reach } = again.health();
        assert(saveProblem?.startsWith("the crash journal could not be"), String(saveProblem));
        assertEquals(reach, "ok", "the vault itself refused nothing, so edits go on");
        Deno.rename = rename;
        again.append(board, await noteChange(again, board, "third"));
        await again.flush(board);
        assertEquals([again.health().saveProblem, again.health().reach], [null, "ok"]);
      } finally {
        Deno.rename = rename;
        await again.close();
      }
    } finally {
      await vault.close();
    }
  });
});

Deno.test("never lost: a note moved to a chunk while the board opens is on the board", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    // The worker being replaced has the board open and saves it at the worst moment: between the
    // two reads of the one that takes its place, whichever of them comes first.
    const replaced = await VaultService.start(folder, replica, false, journalFolder);
    await replaced.loadBoard(board);
    const fresh = await VaultService.start(folder, replica, false, journalFolder);
    let listed = false;
    const readDirectory = Deno.readDir;
    Deno.readDir = (path) => {
      if (String(path).includes("changes")) listed = true;
      return readDirectory(path);
    };
    try {
      await withJournalReads(async (real) => {
        if (listed) await replaced.flush(board);
        const bytes = await real();
        if (!listed) await replaced.flush(board);
        return bytes;
      }, async () => {
        assertEquals(notesIn(await fresh.loadBoard(board)), ["first"]);
      });
    } finally {
      Deno.readDir = readDirectory;
    }
    // Its next save goes through too: the chunk it finds under its number is one it holds.
    fresh.append(board, await noteChange(fresh, board, "second"));
    await fresh.flush(board);
    assertEquals(await onDisk(crashed), { chunks: ["first", "second"], journal: [] });
    await fresh.close();
    await replaced.close();
  });
});

Deno.test("never lost: the journal is only ever removed when a chunk on the disk holds its notes", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    const remove = Deno.remove;
    const removals: { chunks: string[]; journal: string[] }[] = [];
    Deno.remove = async (path, options) => {
      // What the disk holds at the instant before the removal, so a removal too soon shows.
      if (String(path).endsWith(JOURNAL_SUFFIX)) removals.push(await onDisk(crashed));
      await remove(path, options);
    };
    try {
      for (const id of ["second", "third", "fourth"]) {
        vault.append(board, await noteChange(vault, board, id));
        assert(await vault.whenKept(board));
        const told = await onDisk(crashed);
        assert([...told.chunks, ...told.journal].includes(id), `${id} is on the disk once kept`);
        await vault.flush(board);
      }
      await vault.close();
    } finally {
      Deno.remove = remove;
    }
    assert(removals.length >= 3, `the journal was removed ${removals.length} times`);
    for (const { journal } of removals) assertEquals(journal, [], "nothing was in it alone");
  });
});

Deno.test("never lost: a worker asked to stop leaves the journal to the one that takes its place", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    const replaced = await VaultService.start(folder, replica, false, journalFolder);
    const life = newWorkerLife();
    adoptWorkerLife(lifeMessage(life));
    try {
      await withHeldChunks(async ({ reached, letGo }) => {
        await replaced.loadBoard(board);
        const saving = replaced.flush(board);
        await reached;
        // Asked to stop while its save is under way (slot 1 is the stop flag), it runs on.
        Atomics.store(life, 1, 1);
        letGo();
        await saving;
      });
      const left = await new BoardJournal(journalFolder).read(board);
      assertEquals(left.length, 1, "the journal is not touched any more");
    } finally {
      forgetWorkerLife();
    }
    // The same changes in a chunk and in the journal are read back as one.
    assertEquals(await notesAfterStart(crashed), ["first"]);
    await replaced.close();
  });
});

Deno.test("never lost: a board not opened since the crash is searched and replayed with its last note", async () => {
  await afterCrash(async (crashed) => {
    const { folder, journalFolder, board, replica } = crashed;
    const vault = await VaultService.start(folder, replica, false, journalFolder);
    assertEquals(notesIn((await vault.boardHistory(board)).state), ["first"]);
    assertEquals(await onDisk(crashed), { chunks: [], journal: ["first"] }, "nothing is written");
    await vault.close();
  });
});
