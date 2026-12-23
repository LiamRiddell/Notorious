/**
 * An edit is never told done before it is kept, and a fresh vault worker is sent every change
 * it lacks (#1237, ADR-0317). The vault worker is restarted at each step of a save (before a
 * batch reaches it, before its journal record is written, before its chunk, during the chunk,
 * after it), alone and together with the board worker, and a fresh start then finds every note
 * any writer was told was done.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { present, removeWithRetry } from "#test-kit";
import { AppCore } from "../src/appCore.ts";
import { treeChangeOf } from "../testing.ts";
import { runBoardCommand } from "./projectKit.ts";

/**
 * How long a writer waits to be told its note was added before it takes the answer as lost.
 */
const ANSWER_MS = 10_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A core with a vault in `root`, keeping a crash journal when `journal` holds.
 */
async function startCore(root: string, appState: MemoryAppState, journal: boolean) {
  return await AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    ...(journal ? { journalFolder: join(root, "app data", "journal") } : {}),
  }, () => newId());
}

/**
 * A fresh core on the same vault, a board in it, and the test's body; the core is closed after.
 */
async function withBoard(
  journal: boolean,
  body: (core: AppCore, board: string) => Promise<readonly string[]>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-kept-" }));
  const appState = new MemoryAppState();
  try {
    const core = await startCore(root, appState, journal);
    let board = "";
    let told: readonly string[] = [];
    try {
      await core.runCommand("app.vault.create", { name: "Kept", location: root });
      board = present(treeChangeOf(await runBoardCommand(core, { name: "Budget" })).board);
      told = await body(core, board);
    } finally {
      await core.close();
    }
    // A fresh start reads the board from disk alone.
    const again = await startCore(root, appState, journal);
    try {
      assertEquals(await again.reopenLast(), true);
      const onDisk = new Set((await again.openBoard(board)).blocks.map((block) => block.id));
      assertEquals(told.filter((id) => !onDisk.has(id)), [], "every note told done is on disk");
    } finally {
      await again.close();
    }
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Adds note `id`; answers whether the writer was told it was added within ANSWER_MS.
 */
async function addNote(core: AppCore, board: string, id: string): Promise<boolean> {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120 };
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

Deno.test("kept: a board reopened from a vault worker that had not saved keeps its notes when that worker restarts", async () => {
  // No crash journal: the vault worker's memory is the only other copy, the hardest case.
  await withBoard(false, async (core, board) => {
    const told: string[] = [];
    for (let index = 0; index < 10; index++) {
      if (await addNote(core, board, `n${index}`)) told.push(`n${index}`);
    }
    // The board worker fails; the board opens again from the vault worker's memory, then that
    // worker restarts before its half-second save. Only the board worker has the notes now.
    await core.crashBoardWorkerOf(board);
    assertEquals((await core.openBoard(board)).blocks.length, 10);
    await core.restartVaultWorker();
    if (await addNote(core, board, "after")) told.push("after");
    assertEquals(told.length, 11);
    return told;
  });
});

Deno.test("kept: the vault worker restarted at each step of a save, alone and with the board worker", async () => {
  await withBoard(true, async (core, board) => {
    const told: string[] = [];
    // From before the batch reaches the vault worker, through its journal record and the
    // half-second save, to after the chunk is written.
    for (const delay of [0, 1, 3, 10, 30, 100, 300, 480, 520, 600, 800]) {
      for (const both of [false, true]) {
        const id = `n${delay}${both ? "-both" : ""}`;
        // The board is open again after the last round's failure before the note is written; a
        // board that failed three times in a minute is stopped until reopened, as the window does.
        if (core.isBoardUnavailable(board)) await core.reopenBoard(board);
        if (await addNote(core, board, `${id}-ready`)) told.push(`${id}-ready`);
        const answered = addNote(core, board, id);
        await pause(delay);
        const restarting = core.restartVaultWorker();
        // The board worker fails too, while the vault worker is down: what it alone held was
        // never told done, so losing it loses nothing anyone was told was kept.
        if (both) await core.crashBoardWorkerOf(board);
        await restarting;
        if (await answered) told.push(id);
      }
    }
    // Restarts alone never cost an answer: the fresh worker keeps what the board worker sends.
    for (const delay of [0, 1, 3, 10, 30, 100, 300, 480, 520, 600, 800]) {
      assert(told.includes(`n${delay}`), `n${delay} was told done`);
    }
    return told;
  });
});

Deno.test("kept: edits made while the vault worker is down are told done once a fresh one keeps them", async () => {
  await withBoard(true, async (core, board) => {
    await addNote(core, board, "first");
    const restarting = core.restartVaultWorker();
    const ids = Array.from({ length: 8 }, (_, index) => `down${index}`);
    const answers = ids.map((id) => addNote(core, board, id));
    await restarting;
    const results = await Promise.all(answers);
    assertEquals(results, ids.map(() => true), "each is told done once the fresh worker has it");
    return ["first", ...ids];
  });
});

Deno.test("kept: adversarial: the board worker fails while the vault worker restarts and writers write", async () => {
  await withBoard(true, async (core, board) => {
    const told: string[] = [];
    for (let round = 0; round < 4; round++) {
      if (core.isBoardUnavailable(board)) await core.reopenBoard(board);
      const ids = Array.from({ length: 6 }, (_, index) => `r${round}-${index}`);
      const answers = ids.map((id) => addNote(core, board, id));
      const restarting = core.restartVaultWorker();
      await pause(round * 5);
      await core.crashBoardWorkerOf(board);
      await restarting;
      const results = await Promise.all(answers);
      told.push(...ids.filter((_, index) => results[index] === true));
    }
    // The board still takes edits, and they are kept.
    if (core.isBoardUnavailable(board)) await core.reopenBoard(board);
    assertEquals(await addNote(core, board, "last"), true);
    return [...told, "last"];
  });
});
