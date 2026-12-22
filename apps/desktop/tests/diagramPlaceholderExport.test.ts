/**
 * @module
 * An export writes a placeholder's block as it is stored (#1561, ADR-0357): a diagram exported
 * while the diagrams plugin is off is written byte for byte as it is with the plugin on, so turning
 * a feature off never changes or drops what a person takes out of Notorious. The diagram's
 * definition and writers are the diagrams plugin's model part (ADR-0391), joined in every process
 * whatever the switch, so the core is composed here as the app composes it.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { delay } from "@notorious/common";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { boardInProject } from "./projectKit.ts";

Deno.test("a diagram exported with its plugin off is written as it is with the plugin on", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-placeholder-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
      // Diagrams are held back for quality (ADR-0549), so the test opens them with the developer
      // switch to write the diagram it exports.
      development: true,
      unreleasedPlugins: true,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const board = present((await boardInProject(core, "Trip")).board, "Trip");
    const diagram = {
      id: "t1",
      kind: "mermaid",
      x: 0,
      y: 0,
      w: 480,
      h: 220,
      title: "Costs",
      text: "flowchart LR; Costs --> Budget",
    };
    await core.runCommand("app.plugin.set", { name: "diagrams", value: "on" });
    const added = await core.run(
      board,
      [{ command: "board.block.add", input: { block: diagram } }],
      null,
    );
    assert(added.ok, JSON.stringify(added));
    // The core's own view of the board takes the change a moment after the board made it.
    for (let tries = 0; tries < 100; tries++) {
      if ((await core.openBoard(board)).blocks.length === 1) break;
      await delay(50);
    }
    const exported = async (folder: string) => {
      const out = join(root, folder);
      await Deno.mkdir(out);
      const canvas = await core.exportBoard(board, "canvas", out);
      const markdown = await core.exportBoard(board, "markdown", out);
      const files = [...canvas.written, ...markdown.written];
      return await Promise.all(files.map((file) => Deno.readTextFile(join(out, file))));
    };
    const on = await exported("on");
    await core.runCommand("app.plugin.set", { name: "diagrams", value: "off" });
    const off = await exported("off");
    assertEquals(off, on, "the same files, with the same bytes");
    assert(on.some((text) => text.includes("Costs")), "the diagram is in the export");
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});
