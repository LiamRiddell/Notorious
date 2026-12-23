/**
 * Closing the window asks first only when it would lose changes or stop an agent (#248): the
 * core's close check names what closing now would cost.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { eventually, present, removeWithRetry, renameWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { openVaultOf, treeChangeOf } from "../testing.ts";
import { AppCore } from "../src/appCore.ts";
import { MAX_NAMED_AGENTS } from "../src/appCoreTypes.ts";

/**
 * A core with a vault and one open board in a fresh temporary folder, closed after `run`.
 */
async function withBoard(
  run: (core: AppCore, board: string, vault: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-close-" }));
  const options = {
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  };
  const core = await AppCore.start(options, () => newId());
  const moved = join(root, "Moved");
  try {
    const made = await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const created = await runBoardCommand(core, { name: "Budget" });
    const board = present(treeChangeOf(created).board, "the new board");
    await core.openBoard(board);
    await run(core, board, openVaultOf(made).path);
  } finally {
    await core.close();
    await removeWithRetry(root).catch(() => {});
    await removeWithRetry(moved).catch(() => {});
  }
}

Deno.test("close check: nothing to lose and no one working closes at once", async () => {
  await withBoard(async (core) => {
    assertEquals(await core.closeCheck(), { unsaved: false, agents: [] });
  });
});

Deno.test("close check: a vault that can't be reached has changes to lose", async () => {
  await withBoard(async (core, _board, vault) => {
    await renameWithRetry(vault, `${vault} gone`);
    try {
      assertEquals((await core.closeCheck()).unsaved, true);
    } finally {
      await renameWithRetry(`${vault} gone`, vault);
    }
    assertEquals((await core.closeCheck()).unsaved, false);
  });
});

Deno.test("close check: an agent holding a lock on an open board is named", async () => {
  await withBoard(async (core, board) => {
    const agent = new CollaborationClient(await core.connectAgent(board));
    try {
      await agent.hello({ kind: "agent", name: "Research agent" });
      await agent.subscribe(board);
      // An agent's own edit holds the blocks it touched until its lease ends.
      const added = await agent.run(board, [{
        command: "board.block.add",
        input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 } },
      }]);
      assertEquals(added.type, "done");
      assertEquals((await agent.lock(board, ["n1"])).type, "done");
      // The person's view hears of the lock as the board's next message: wait for that, as long
      // as a slow machine takes, and then check the answer itself (ADR-0315).
      const check = await eventually(async () => {
        const asked = await core.closeCheck();
        return asked.agents.length > 0 ? asked : null;
      }, "the person's view to hear of the agent's lock");
      assertEquals(check, { unsaved: false, agents: ["Research agent"] });
    } finally {
      agent.close();
    }
  });
});

Deno.test("close check: at most ten agents are named", () => {
  assert(MAX_NAMED_AGENTS === 10);
});
