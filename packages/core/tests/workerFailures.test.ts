/**
 * No change is lost when a worker fails (#268): the vault worker killed mid-burst, then the
 * board worker, and every change any writer was told was done is on disk afterwards.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { present } from "#test-kit";
import { treeChangeOf } from "../testing.ts";

/**
 * A core keeping a crash journal, with a vault in `root`.
 */
async function startCore(root: string, appState: MemoryAppState): Promise<AppCore> {
  return await AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "app data", "journal"),
  }, () => newId());
}

/**
 * Adds notes `from` to `to` (not included), each its own change the writer is told is done.
 */
async function addNotes(core: AppCore, board: string, from: number, to: number): Promise<void> {
  for (let index = from; index < to; index++) {
    const block = { id: `n${index}`, kind: "note", x: index * 10, y: 0, w: 320, h: 120 };
    assertEquals(
      (await core.run(board, [{ command: "board.block.add", input: { block } }], null)).ok,
      true,
    );
  }
}

Deno.test("failures: the vault worker, then the board worker, killed mid-burst lose nothing", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-failures-" }));
  const appState = new MemoryAppState();
  try {
    const core = await startCore(root, appState);
    let board = "";
    try {
      await core.runCommand("app.vault.create", { name: "My vault", location: root });
      const created = await runBoardCommand(core, { name: "Budget" });
      board = present(treeChangeOf(created).board, "the new board");
      await addNotes(core, board, 0, 10);
      // The vault worker dies before its half-second save; the board worker still holds every
      // batch it has not confirmed and sends them to the new one.
      await core.restartVaultWorker();
      await addNotes(core, board, 10, 20);
      // Then the board worker dies; the board reloads from the new vault worker.
      await core.crashBoardWorkerOf(board);
      assertEquals((await core.openBoard(board)).blocks.length, 20);
      await addNotes(core, board, 20, 25);
    } finally {
      await core.close();
    }
    // Everything is on disk: a fresh start reads all 25 notes.
    const again = await startCore(root, appState);
    try {
      assertEquals(await again.reopenLast(), true);
      const ids = (await again.openBoard(board)).blocks.map((block) => block.id).sort();
      assertEquals(ids, Array.from({ length: 25 }, (_, index) => `n${index}`).sort());
    } finally {
      await again.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
