/**
 * @module
 * A feature held back inside a plugin that ships, in the app as composed (ADR-0421): with the real
 * connectors package and the connectors on, Connect near is absent from the core's
 * registry while every other connector command is there, a run of edits that names it is refused
 * as held back, and a line on the board keeps every byte. The developer switch registers it.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { present, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * The held command.
 */
const HELD = "board.block.connect_near";

/**
 * A public build's core composed as the app composes it, with the connectors on and a board, handed
 * to `body`; `open` sets the developer switch.
 */
async function withBoard(
  open: boolean,
  body: (core: AppCore, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-feature-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginDefaults: "public",
      plugins: "connectors stickies",
      ...(open ? { unreleasedPlugins: true } : {}),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    await body(core, present((await boardInProject(core, "Trip")).board, "Trip"));
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("the composed connectors ship without Connect near, and a run that names it is refused as held", async () => {
  await withBoard(false, async (core, board) => {
    assertEquals(core.commands.get(HELD), undefined);
    const others = core.commands.list().filter((command) =>
      command.name.startsWith("board.connector.")
    );
    assert(others.length > 3, "the rest of the connectors' commands are there");
    const run = await core.run(
      board,
      [{ command: HELD, input: { id: "c1", kind: "sticky" } }],
      null,
    );
    assert(!run.ok);
    assertEquals(run.code, "missing");
    assertStringIncludes(run.message, "held back until a later release (feature.unreleased)");
  });
});

Deno.test("the developer switch registers it in the composed app", async () => {
  await withBoard(true, (core) => {
    assert(core.commands.get(HELD) !== undefined);
    return Promise.resolve();
  });
});

Deno.test("a held value inside a command that ships is refused by name: a flow, and a removal that reconnects", async () => {
  await withBoard(false, async (core, board) => {
    const flow = await core.run(board, [{
      command: "board.connector.style",
      input: { ids: ["c1"], patch: { flow: "forward" } },
    }], null);
    assert(!flow.ok);
    assertEquals(flow.code, "not_allowed");
    assertStringIncludes(flow.message, "feature.unreleased");
    const reconnect = await core.run(board, [{
      command: "board.block.remove",
      input: { id: "b1", reconnect: true },
    }], null);
    assert(!reconnect.ok);
    assertStringIncludes(reconnect.message, "Delete and reconnect is held back");
    assertEquals(core.commands.get("board.block.connect_near"), undefined, "Connect near");
    assert(core.commands.get("board.connector.add_many") !== undefined, "an agent's route stays");
  });
});
