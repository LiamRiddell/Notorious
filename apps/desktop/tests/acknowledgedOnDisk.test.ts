/**
 * What a note told done means on disk, and what a kill the moment after it cannot take away
 * (#4096, ADR-0317). A writer is told its edit is done only once the vault worker keeps it, in a
 * chunk or the crash journal, so the files hold it at that moment: these tests read the vault's
 * own files as the answer arrives, then end the worker that kept it, or the board worker that sent
 * it, or both, at once and at the step right after, and read the files and the restarted board
 * again. A note in neither a chunk nor the journal, or in the files and not in the board that
 * opens from them, is a lost edit.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { AppCore } from "@notorious/core";
import { MemoryAppState, newId } from "@notorious/vault";
import { ownField } from "@notorious/validation";
import { readBoardFiles } from "../chaos/whereabouts.ts";
import { removeWithRetry } from "#test-kit";

/**
 * How long a writer waits to be told its note was added before it takes the answer as lost.
 */
const ANSWER_MS = 10_000;

/**
 * Where a run's files are: the root, the crash journal under it, and the core's shared app state.
 */
interface Run {
  readonly root: string;
  readonly journalFolder: string;
  readonly appState: MemoryAppState;
}

/**
 * Starts a core on `run`'s folders.
 */
function startCore(run: Run): Promise<AppCore> {
  return AppCore.start({
    appState: run.appState,
    person: "Sam",
    defaultLocation: join(run.root, "Documents"),
    journalFolder: run.journalFolder,
  }, () => newId());
}

/**
 * Makes a vault with one board in it, and answers the board.
 */
async function boardIn(core: AppCore, root: string): Promise<string> {
  await core.runCommand("app.vault.create", { name: "Disk", location: root });
  const project = ownField(
    await core.runCommand("vault.project.create", { name: "Disk" }),
    "created",
  );
  const made = await core.runCommand("vault.board.create", { name: "Disk", parent: project });
  const board = ownField(made, "board");
  assert(typeof board === "string", "the board was made");
  return board;
}

/**
 * Adds note `id` and answers whether the writer was told it was done within ANSWER_MS.
 */
async function addNote(core: AppCore, board: string, id: string): Promise<boolean> {
  const block = { id, kind: "note", x: 0, y: 0, w: 200, h: 100 };
  const call = core.run(board, [{ command: "board.block.add", input: { block } }], null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((
    resolve,
  ) => (timer = setTimeout(() => resolve(false), ANSWER_MS)));
  try {
    return await Promise.race([call.then((result) => result.ok, () => false), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether a board is open again after a kill, as a window would make it.
 */
async function reopenIfStopped(core: AppCore, board: string): Promise<void> {
  if (core.isBoardUnavailable(board)) await core.reopenBoard(board);
}

/**
 * The kills the run makes the moment a note is told done, in turn: the vault worker, the board
 * worker, both together, and the board worker then the vault worker.
 */
const KILLS = ["vault worker", "board worker", "both at once", "board worker, then vault worker"];

/**
 * Ends the workers as `kill` says, and answers once both are running again.
 */
async function kill(core: AppCore, board: string, how: string): Promise<void> {
  if (how === "vault worker") await core.restartVaultWorker();
  else if (how === "board worker") await core.crashBoardWorkerOf(board);
  else if (how === "both at once") {
    await Promise.all([core.restartVaultWorker(), core.crashBoardWorkerOf(board)]);
  } else {
    await core.crashBoardWorkerOf(board);
    await core.restartVaultWorker();
  }
}

/**
 * A fresh run in a folder of its own, closed and removed after `body`.
 */
async function inRun(body: (run: Run) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-acknowledged-" }));
  try {
    await body({
      root,
      journalFolder: join(root, "app data", "journal"),
      appState: new MemoryAppState(),
    });
  } finally {
    await removeWithRetry(root);
  }
}

Deno.test("acknowledged: a note told done is in a chunk or the journal, and survives the kill right after it", async () => {
  await inRun(async (run) => {
    const core = await startCore(run);
    const told: string[] = [];
    let board = "";
    try {
      board = await boardIn(core, run.root);
      for (let index = 0; index < 12; index++) {
        const id = `note${index}`;
        await reopenIfStopped(core, board);
        if (!(await addNote(core, board, id))) continue;
        told.push(id);
        // The step right after the answer: the files already hold the note, whatever is killed.
        const files = await readBoardFiles(run.root, run.journalFolder, board);
        assertEquals(files.unreadable, null);
        assert(
          files.chunks.has(id) || files.journal.has(id),
          `${id} was told done and is in neither a chunk nor the journal`,
        );
        const how = KILLS[index % KILLS.length] ?? "vault worker";
        await kill(core, board, how);
        await reopenIfStopped(core, board);
        const after = await readBoardFiles(run.root, run.journalFolder, board);
        assert(after.chunks.has(id) || after.journal.has(id), `${id} is gone after the ${how}`);
        const held = new Set((await core.openBoard(board)).blocks.map((block) => block.id));
        assertEquals(told.filter((note) => !held.has(note)), [], `after the ${how}`);
      }
      assert(told.length >= 8, `only ${told.length} notes were told done`);
    } finally {
      await core.close();
    }
    // A fresh start reads the board from the files alone, as after the app was closed.
    const again = await startCore(run);
    try {
      assertEquals(await again.reopenLast(), true);
      const held = new Set((await again.openBoard(board)).blocks.map((block) => block.id));
      assertEquals(told.filter((note) => !held.has(note)), []);
    } finally {
      await again.close();
    }
  });
});
