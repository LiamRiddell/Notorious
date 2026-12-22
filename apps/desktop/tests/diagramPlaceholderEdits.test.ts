/**
 * @module
 * The core refuses an edit of a hidden kind's block (#1570, ADR-0357): in the public build, with
 * the Diagrams plugin turned off, a diagram the board already holds is moved and locked like any block, but a
 * rename or a restyle, whether the person's page sends it (a shortcut key that restyles the
 * selection) or an agent does, is refused with `not_allowed` naming the plugin, and the diagram is
 * left as it was. Turning Diagrams on lets the same edit through. A later version's block reaches
 * the page as the placeholder it draws (placeholderBoard.test.ts reads that through a view). The
 * diagram's definition is the diagrams plugin's model part (ADR-0391), joined in every process
 * whatever the switch, so the core is composed here as the app composes it.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { delay } from "@notorious/common";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import { isNotoriousError } from "@notorious/validation/errors";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * A core of the public build with a vault and a board holding a diagram written as an import
 * brings one in, which keeps a hidden kind (ADR-0362).
 */
async function withDiagram(body: (core: AppCore, board: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-placeholder-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginDefaults: "public",
      // The diagram's model and command are the diagrams plugin's, composed as the app does.
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    // Diagrams are held back for quality (ADR-0549): off in the public build with no choice made.
    const board = present((await boardInProject(core, "Trip")).board, "Trip");
    // Added as an import adds it, which keeps a kind whose plugin is off.
    const diagram = { id: "t1", kind: "mermaid", x: 0, y: 0, w: 400, h: 200, title: "Costs" };
    const add = [{ command: "board.block.add", input: { block: diagram } }];
    const added = await core.run(board, add, null, null, true);
    assert(added.ok, JSON.stringify(added));
    await until(async () => (await core.openBoard(board)).blocks.length === 1);
    await body(core, board);
  } finally {
    await core.close();
    await Deno.remove(join(root), { recursive: true });
  }
}

/**
 * Waits until `ready` answers true, for at most five seconds.
 */
async function until(ready: () => Promise<boolean> | boolean): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if (await ready()) return;
    await delay(50);
  }
  assert(false, "timed out");
}

/**
 * The diagram as the page reads it.
 */
async function diagramOf(core: AppCore, board: string) {
  return (await core.openBoard(board)).blocks.find((block) => block.id === "t1");
}

Deno.test("the page's edit of a hidden kind's block is refused by the plugin's name; a move is not", async () => {
  await withDiagram(async (core, board) => {
    const moved = await core.run(board, [{
      command: "board.block.move",
      input: { id: "t1", x: 50, y: 60 },
    }], null);
    assert(moved.ok, JSON.stringify(moved));
    for (
      const call of [
        { command: "board.block.rename", input: { id: "t1", title: "Renamed" } },
        { command: "board.block.style", input: { ids: ["t1"], patch: { fill: "#ff0000" } } },
      ]
    ) {
      const refused = await core.run(board, [call], null);
      assert(!refused.ok, call.command);
      assertEquals(refused.code, "not_allowed", refused.message);
      assertStringIncludes(refused.message, "needs the diagrams plugin, which is off");
    }
    const diagram = await diagramOf(core, board);
    assertEquals([diagram?.title, diagram?.x, diagram?.y], ["Costs", 50, 60]);
    // A held plugin cannot be turned on, so the same rename stays refused and the title stays.
    const turnOn = await assertRejects(() =>
      core.runCommand("app.plugin.set", { name: "diagrams", value: "on" })
    );
    assert(isNotoriousError(turnOn, "plugin.unreleased"), String(turnOn));
    const still = await core.run(board, [{
      command: "board.block.rename",
      input: { id: "t1", title: "On" },
    }], null);
    assert(!still.ok, "a held plugin's block cannot be renamed");
    assertEquals((await diagramOf(core, board))?.title, "Costs");
  });
});

Deno.test("an agent's edit of a hidden kind's block is refused by the plugin's name", async () => {
  await withDiagram(async (core, board) => {
    const agent = new CollaborationClient(await core.connectAgent(board));
    try {
      await agent.hello({ kind: "agent", name: "Scout" });
      await agent.subscribe(board);
      // The agent adds a diagram of its own straight to the board, so no hold of the person's is in
      // its way; the board worker hides the kind all the same.
      const diagram = { id: "t2", kind: "mermaid", x: 500, y: 0, w: 400, h: 200, title: "Theirs" };
      const made = await agent.run(board, [{
        command: "board.block.add",
        input: { block: diagram },
      }]);
      assert(made.type === "done", made.type === "refused" ? made.message : made.type);
      const renamed = await agent.run(board, [{
        command: "board.block.rename",
        input: { id: "t2", title: "<script>alert(1)</script>" },
      }]);
      assert(renamed.type === "refused", renamed.type);
      assertEquals(renamed.code, "not_allowed", renamed.message);
      assertStringIncludes(renamed.message, "diagrams plugin");
      const locked = await agent.run(board, [{
        command: "board.block.lock",
        input: { ids: ["t2"] },
      }]);
      assert(locked.type === "done", locked.type === "refused" ? locked.message : locked.type);
      const theirs = async () =>
        (await core.openBoard(board)).blocks.find((block) => block.id === "t2");
      await until(async () => (await theirs())?.locked === true);
      assertEquals((await theirs())?.title, "Theirs", "the rename never reached it");
    } finally {
      agent.close();
    }
  });
});
