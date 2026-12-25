/**
 * @module
 * A board whose old history was thinned, opened through the core (ADR-0064, #4389): every note is
 * there for a person and for an agent, and an edit is kept over a restart and a worker's stop.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../module.ts";
import { removeWithRetry } from "#test-kit";
import { sixNotes, thinOnDisk } from "./thinnedKit.ts";

const NOTES = ["n0", "n1", "n2", "n3", "n4", "n5"];

/**
 * The ids of the blocks a person sees on `board`.
 */
async function idsSeen(core: AppCore, board: string): Promise<string[]> {
  return (await core.openBoard(board)).blocks.map((block) => block.id).toSorted();
}

/**
 * Adds the note `id` to `board` as the person.
 */
async function adds(core: AppCore, board: string, id: string): Promise<void> {
  const block = { id, kind: "note", x: 0, y: 200, w: 320, h: 120 };
  const result = await core.run(board, [{ command: "board.block.add", input: { block } }], null);
  assert(result.ok);
}

/**
 * Runs `use` with a six-note board thinned at its first `cut` changes: `start` starts a core on
 * its vault, and every core started is closed after.
 */
async function withThinnedBoard(
  cut: number,
  use: (board: string, start: () => Promise<AppCore>) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-thinned-" }));
  const location = join(root, "Documents");
  const options = { appState: new MemoryAppState(), person: "Sam", defaultLocation: location };
  const started: AppCore[] = [];
  try {
    const { folder, board } = await sixNotes(options, location, () => Promise.resolve(null));
    await thinOnDisk(folder, board, cut, options.appState);
    await use(board, async () => {
      await started.pop()?.close();
      const core = await AppCore.start(options, () => newId());
      started.push(core);
      assertEquals(await core.reopenLast(), true);
      return core;
    });
  } finally {
    await started.pop()?.close();
    await removeWithRetry(root);
  }
}

Deno.test("thinned board: it opens with every note, and an edit is there after the next start", async () => {
  await withThinnedBoard(4, async (board, start) => {
    const core = await start();
    assertEquals(await idsSeen(core, board), NOTES);
    await adds(core, board, "later");
    assertEquals(await idsSeen(await start(), board), ["later", ...NOTES]);
  });
});

Deno.test("thinned board: one with no change kept after the cut opens with every note", async () => {
  await withThinnedBoard(6, async (board, start) => {
    assertEquals(await idsSeen(await start(), board), NOTES);
  });
});

Deno.test("thinned board: an agent that subscribes holds every note and follows the next edit", async () => {
  await withThinnedBoard(4, async (board, start) => {
    const core = await start();
    const agent = new CollaborationClient(await core.connectAgent(board));
    try {
      await agent.hello({ kind: "agent", name: "Planner" });
      await agent.subscribe(board);
      assertEquals(agent.replica(board)?.blockIds().toSorted(), NOTES);
      const block = { id: "agent", kind: "note", x: 0, y: 400, w: 320, h: 120 };
      const reply = await agent.run(board, [{ command: "board.block.add", input: { block } }]);
      assertEquals(reply.type, "done");
      assertEquals(await idsSeen(core, board), ["agent", ...NOTES]);
    } finally {
      agent.close();
    }
  });
});

Deno.test("thinned board: an edit is there after the vault worker stops right behind it", async () => {
  await withThinnedBoard(4, async (board, start) => {
    const core = await start();
    await adds(core, board, "later");
    await core.restartVaultWorker();
    assertEquals(await idsSeen(core, board), ["later", ...NOTES]);
    assertEquals(await idsSeen(await start(), board), ["later", ...NOTES]);
  });
});
