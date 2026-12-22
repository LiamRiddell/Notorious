/**
 * @module
 * A board worker that fails on its own, on the real workers under the core's supervisor (#1445):
 * the board comes back from the vault worker with every note told done, the page is told it
 * reloaded, and it takes writes again; a worker that fails three times in a minute stops its
 * boards alone, refused by name until Reopen, and nothing loops. No time is held to a limit
 * here: `deno task benchmark:core` times the recovery alone on the machine.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { eventually, present } from "#test-kit";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { BoardUnavailable } from "../src/boardPool.ts";
import { treeChangeOf } from "../testing.ts";
import { runBoardCommand } from "./projectKit.ts";

/**
 * Adds the note `id` to `board`; answers whether the core told the writer it was done.
 */
async function addNote(core: AppCore, board: string, id: string): Promise<boolean> {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120 };
  return (await core.run(board, [{ command: "board.block.add", input: { block } }], null)).ok;
}

/**
 * Fails the worker of `board` and waits for the core to say the board reloaded.
 */
async function failAndReload(core: AppCore, events: AppEvent[], board: string): Promise<void> {
  const before = events.length;
  core.failBoardWorkerOf(board);
  await eventually(
    () =>
      events.slice(before).some((event) =>
        event.type === "board.reloaded" && event.board === board
      ),
    "the board's reload",
  );
}

Deno.test("failed board worker: the board comes back with every note told done, twice, then stops alone", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-failed-worker-" }));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "app data", "journal"),
  }, () => newId());
  const events: AppEvent[] = [];
  const stop = core.listen((event) => events.push(event));
  // The supervisor logs the worker it stops; the lines are kept for the test to read.
  const logged: string[] = [];
  const restore = routeErrorLog((line) => logged.push(line));
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const board = present(treeChangeOf(await runBoardCommand(core, { name: "Plan" })).board);
    const ids = (await core.openBoard(board)).blocks.map((block) => block.id);
    assertEquals(ids, []);
    for (const id of ["a1", "a2", "a3"]) assert(await addNote(core, board, id));
    await failAndReload(core, events, board);
    const first = (await core.openBoard(board)).blocks.map((block) => block.id).sort();
    assertEquals(first, ["a1", "a2", "a3"]);
    assert(await addNote(core, board, "b1"), "the board refused a write after it came back");
    await failAndReload(core, events, board);
    const second = (await core.openBoard(board)).blocks.map((block) => block.id).sort();
    assertEquals(second, ["a1", "a2", "a3", "b1"]);
    // The third failure in a minute stops the worker: its boards are refused by name.
    await failAndReload(core, events, board);
    await assertRejects(() => core.openBoard(board), BoardUnavailable, "stopped responding");
    assertEquals(core.isBoardUnavailable(board), true);
    assert(logged.some((line) => line.includes('"worker.stopped"')), logged.join("\n"));
    // Reopen brings the board back with everything it held.
    await core.reopenBoard(board);
    const reopened = (await core.openBoard(board)).blocks.map((block) => block.id).sort();
    assertEquals(reopened, ["a1", "a2", "a3", "b1"]);
    assert(await addNote(core, board, "c1"), "the reopened board refused a write");
  } finally {
    stop();
    restore();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});
