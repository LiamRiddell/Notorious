/**
 * Where a note is, read from the vault's files at the end of a chaos run (#4096): in a chunk, in
 * the crash journal alone, or in neither, and a line that says so for each note a problem is
 * about. The files are read as they are, never through the worker that wrote them, and a read
 * that cannot be made is answered, not thrown.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { AppCore } from "@notorious/core";
import { Board } from "@notorious/model";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { ownField } from "@notorious/validation";
import {
  boardFolder,
  BoardJournal,
  DocumentStore,
  LocalFolderStorage,
  MemoryAppState,
  newId,
} from "@notorious/vault";
import { numberAfter } from "../chaos/chaos.ts";
import { removeWithRetry } from "#test-kit";
import {
  type BoardFiles,
  describeNote,
  describeSome,
  MOST_SPELLED_OUT,
  type NoteFacts,
  readBoardFiles,
} from "../chaos/whereabouts.ts";

/**
 * Runs `body` with the error log routed away from the terminal, and answers its lines.
 */
async function quietly(body: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    await body();
  } finally {
    restore();
  }
  return lines;
}

/**
 * A vault in a folder of its own with one board that holds `kept`, closed so every chunk is
 * written; answers the board and the folders, and removes them after `body`.
 */
async function withBoardOnDisk(
  body: (root: string, journalFolder: string, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-whereabouts-" }));
  const journalFolder = join(root, "app data", "journal");
  try {
    const core = await AppCore.start({
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      journalFolder,
    }, () => newId());
    let board = "";
    try {
      // A vault with a project and a board, and one note added to the board.
      await core.runCommand("app.vault.create", { name: "Where", location: root });
      const project = ownField(
        await core.runCommand("vault.project.create", { name: "P" }),
        "created",
      );
      const made = await core.runCommand("vault.board.create", { name: "B", parent: project });
      board = String(ownField(made, "board"));
      const block = { id: "kept", kind: "note", x: 0, y: 0, w: 200, h: 100 };
      const added = await core.run(board, [{ command: "board.block.add", input: { block } }], null);
      assert(added.ok, "the note was added");
    } finally {
      // Closing keeps every change in a chunk, so the files are whole when the body reads them.
      await core.close();
    }
    await body(root, journalFolder, board);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * The board's document as its files hold it, opened from the one vault under `root`.
 */
async function storeOf(root: string, board: string): Promise<DocumentStore> {
  const vault = (await Array.fromAsync(Deno.readDir(root))).find((entry) =>
    entry.isDirectory && entry.name !== "app data" && entry.name !== "Documents"
  );
  assert(vault !== undefined, "the vault folder is there");
  const storage = await LocalFolderStorage.open(join(root, vault.name));
  return await DocumentStore.open(storage, boardFolder(board), newId());
}

/**
 * Moves the notes in the board's journal to a chunk as the vault worker does: the chunk is written
 * first, and the journal emptied after.
 */
async function saveJournal(root: string, journalFolder: string, board: string): Promise<void> {
  const journal = new BoardJournal(join(journalFolder, "vault"));
  const store = await storeOf(root, board);
  for (const record of await journal.read(board)) store.document.import(record);
  assert(await store.save() !== null, "the chunk is written");
  await journal.clear(board);
}

/**
 * Reads the board's files with `move` run once between the two reads, whichever of them comes
 * first: right before the journal at `journal` is read when a chunk was read already, and right
 * after it when none was.
 */
async function readWhile(
  journal: string,
  move: () => Promise<void>,
  read: () => Promise<BoardFiles>,
): Promise<BoardFiles> {
  const { open, readFile } = Deno;
  let chunkRead = false;
  const restore = () => {
    Deno.open = open;
    Deno.readFile = readFile;
  };
  Deno.open = (path, options) => {
    if (String(path).endsWith(".chg")) chunkRead = true;
    return open(path, options);
  };
  Deno.readFile = async (path, options) => {
    if (path !== journal) return await readFile(path, options);
    // The move itself reads the files too, so nothing is watched any more.
    restore();
    if (chunkRead) await move();
    const bytes = await readFile(path, options);
    if (!chunkRead) await move();
    return bytes;
  };
  try {
    return await read();
  } finally {
    restore();
  }
}

/**
 * Writes a crash journal record for a note `id` added to the board's files, as the vault worker
 * does when it takes a batch in, without saving it to a chunk.
 */
async function journalNote(
  root: string,
  journalFolder: string,
  board: string,
  id: string,
): Promise<string> {
  const store = await storeOf(root, board);
  const before = store.document.version();
  const edited = Board.open(store.document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  edited.commit();
  const folder = join(journalFolder, "vault");
  assert(await new BoardJournal(folder).append(board, store.document.exportSince(before)));
  return join(folder, `${board}.journal`);
}

Deno.test("whereabouts: a note in a chunk, one only in the journal, and one in neither are told apart", async () => {
  await withBoardOnDisk(async (root, journalFolder, board) => {
    const path = await journalNote(root, journalFolder, board, "journaled");
    const files = await readBoardFiles(root, journalFolder, board);
    assertEquals(files.unreadable, null);
    assertEquals([...files.chunks], ["kept"]);
    assertEquals([...files.journal], ["journaled"]);
    assertEquals(files.tornBytes, 0);
    assert(!files.chunks.has("nowhere") && !files.journal.has("nowhere"));
    // A write cut off at the journal's end is counted, and the whole records before it still read.
    const file = await Deno.open(path, { append: true });
    await file.write(new Uint8Array([7, 7, 7]));
    file.close();
    const torn = await readBoardFiles(root, journalFolder, board);
    assertEquals([...torn.journal], ["journaled"]);
    assertEquals(torn.tornBytes, 3);
  });
});

Deno.test("whereabouts: a note the vault worker moves to a chunk between the two reads is found (#4343)", async () => {
  await withBoardOnDisk(async (root, journalFolder, board) => {
    const path = await journalNote(root, journalFolder, board, "moving");
    const files = await readWhile(
      path,
      () => saveJournal(root, journalFolder, board),
      () => readBoardFiles(root, journalFolder, board),
    );
    assertEquals(files.unreadable, null);
    assert(
      files.chunks.has("moving") || files.journal.has("moving"),
      "a note that only moved is never in neither",
    );
    // The move did happen: the journal is gone, and the note is in a chunk.
    await assertRejects(() => Deno.stat(path), Deno.errors.NotFound);
    const after = await readBoardFiles(root, journalFolder, board);
    assertEquals([after.chunks.has("moving"), after.journal.size], [true, 0]);
  });
});

Deno.test("whereabouts: a note that is really nowhere is still reported, while another moves (#4343)", async () => {
  await withBoardOnDisk(async (root, journalFolder, board) => {
    // The loss this reader is there to find: the journal emptied with no chunk written.
    await journalNote(root, journalFolder, board, "lost");
    await new BoardJournal(join(journalFolder, "vault")).clear(board);
    const path = await journalNote(root, journalFolder, board, "moving");
    const files = await readWhile(
      path,
      () => saveJournal(root, journalFolder, board),
      () => readBoardFiles(root, journalFolder, board),
    );
    assertEquals(files.unreadable, null);
    assert(files.chunks.has("moving") || files.journal.has("moving"));
    assert(!files.chunks.has("lost") && !files.journal.has("lost"), "it is in neither");
  });
});

Deno.test("whereabouts: a journal that is there and cannot be read is said to be, never read as empty (#4343)", async () => {
  await withBoardOnDisk(async (root, journalFolder, board) => {
    // A folder where the journal file goes cannot be read as one, on any system.
    await Deno.mkdir(join(journalFolder, "vault", `${board}.journal`), { recursive: true });
    await quietly(async () => {
      const files = await readBoardFiles(root, journalFolder, board);
      assert(files.unreadable !== null, "nothing is said about where a note is");
    });
  });
});

Deno.test("whereabouts: a board with no journal, and a folder with no vault, are answered, never thrown", async () => {
  await withBoardOnDisk(async (root, journalFolder, board) => {
    const bare = await readBoardFiles(root, join(root, "no journals here"), board);
    assertEquals([bare.unreadable, [...bare.journal], bare.tornBytes], [null, [], 0]);
    const lines = await quietly(async () => {
      const empty = await Deno.makeTempDir({ prefix: "notorious-no-vault-" });
      try {
        const none = await readBoardFiles(empty, journalFolder, board);
        assert(none.unreadable !== null && none.chunks.size === 0);
      } finally {
        await removeWithRetry(empty);
      }
    });
    assertEquals(lines, []);
  });
});

Deno.test("whereabouts: hostile: a board id that is not a vault id reads nothing", async () => {
  await withBoardOnDisk(async (root, journalFolder) => {
    // What is refused is logged as any failure is; here the log is only kept off the terminal.
    await quietly(async () => {
      for (const board of ["../escape", "", "__proto__", "x".repeat(26)]) {
        const files = await readBoardFiles(root, journalFolder, board);
        assert(files.unreadable !== null, `${board} reads as unreadable`);
        assertEquals([files.chunks.size, files.journal.size], [0, 0]);
      }
    });
  });
});

/**
 * Facts about a note, over files that hold what each flag says.
 */
function facts(held: Partial<NoteFacts> & { chunk?: boolean; journal?: boolean }): NoteFacts {
  const files = (chunk: boolean, journal: boolean): BoardFiles => ({
    chunks: new Set(chunk ? ["a-1"] : []),
    journal: new Set(journal ? ["a-1"] : []),
    tornBytes: 0,
    unreadable: null,
  });
  return {
    note: "a-1",
    writer: "agent3",
    toldDone: true,
    inCore: true,
    inFreshStart: null,
    before: files(held.chunk === true, held.journal === true),
    after: null,
    clients: [],
    ...held,
  };
}

Deno.test("whereabouts: a line says who wrote the note, whether they were told, and where it is", () => {
  assertEquals(
    describeNote(facts({ chunk: true })),
    "a-1 (agent3's, told done): core yes; before the core closed, chunks yes, journal no; replicas holding it: none",
  );
  assertEquals(
    describeNote(facts({ journal: true, inCore: false, clients: ["agent9", "agent12"] })),
    "a-1 (agent3's, told done): core no; before the core closed, chunks no, journal yes; replicas holding it: agent9 agent12",
  );
  const lost = describeNote(facts({ toldDone: false, writer: null, inFreshStart: false }));
  assert(lost.startsWith("a-1 (no writer's)"), lost);
  assert(lost.includes("chunks no, journal no") && lost.includes("fresh start no"), lost);
  const closed = describeNote(
    facts({
      after: { chunks: new Set(["a-1"]), journal: new Set(), tornBytes: 0, unreadable: null },
    }),
  );
  assert(closed.includes("after the core closed, chunks yes"), closed);
  const unread = describeNote(
    facts({ before: { chunks: new Set(), journal: new Set(), tornBytes: 0, unreadable: "gone" } }),
  );
  assert(unread.includes("files unreadable (gone)"), unread);
});

Deno.test("whereabouts: a long list is spelled out up to a limit and the rest counted", () => {
  const notes = Array.from({ length: MOST_SPELLED_OUT + 5 }, (_, index) => `a-${index}`);
  const lines = describeSome(notes, (note) => facts({ note }));
  assertEquals(lines.length, MOST_SPELLED_OUT + 1);
  assertEquals(lines.at(-1), "... and 5 more");
  assertEquals(describeSome([], () => facts({})), []);
  assertEquals(describeSome(["a-1"], () => facts({})).length, 1);
});

Deno.test("chaos: a flag's number is read from the arguments, and anything else keeps the default", () => {
  assertEquals(numberAfter(["--seed", "42"], "--seed", 7), 42);
  assertEquals(numberAfter([], "--seed", 7), 7);
  assertEquals(numberAfter(["--seed"], "--seed", 7), 7);
  for (const value of ["0", "-3", "1.5", "NaN", "abc", "", "9007199254740993", "Infinity"]) {
    assertEquals(numberAfter(["--seed", value], "--seed", 7), 7, value);
  }
  assertEquals(numberAfter(["--runs", "3", "--seed", "9"], "--seed", 7), 9);
});
