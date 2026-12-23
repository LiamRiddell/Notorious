/**
 * @module
 * A board holding blocks of an unreleased plugin's kind (ADR-0403): in the public build, with the
 * stamps held back and the device's stored choice saying on, a stamp an import brought in is kept
 * byte for byte, as a block of a plugin that is off is (ADR-0362). It moves and locks, an edit of
 * anything else is refused naming the plugin, a new stamp is refused by name, and turning the
 * plugin on is refused too. With the developer switch, the same edit goes through. The stamp's
 * definition is the stamps plugin's model part, joined in every process whatever the switch, so
 * the core is composed here as the app composes it.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { delay } from "@notorious/common";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import { isNotoriousError } from "@notorious/validation/errors";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * The stamp the board holds, as an import writes it.
 */
const STAMP = {
  id: "s1",
  kind: "stamp",
  x: 0,
  y: 0,
  w: 48,
  h: 48,
  style: { stamp: "heart" },
} as const;

/**
 * A core of the public build whose device chose the stamps on, with a vault and a board holding
 * a stamp, handed to `body`; `open` sets the developer switch.
 */
async function withStamp(
  open: boolean,
  body: (core: AppCore, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unreleased-" }));
  const appState = new MemoryAppState();
  await appState.setSetting("plugins.choices", JSON.stringify({ stamps: true }));
  const core = await AppCore.start(
    {
      appState,
      person: "Sam",
      defaultLocation: root,
      pluginDefaults: "public",
      plugins: "stamps",
      ...(open ? { unreleasedPlugins: true } : {}),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const board = present((await boardInProject(core, "Trip")).board, "Trip");
    // Added as an import adds it, which keeps a kind whose plugin is off or held back.
    const added = await core.run(
      board,
      [{ command: "board.block.add", input: { block: STAMP } }],
      null,
      null,
      true,
    );
    assert(added.ok, JSON.stringify(added));
    await until(async () => (await stampOf(core, board)) !== undefined);
    await body(core, board);
  } finally {
    await core.close();
    await removeWithRetry(join(root));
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
 * The stamp as the page reads it.
 */
async function stampOf(core: AppCore, board: string) {
  return (await core.openBoard(board)).blocks.find((block) => block.id === "s1");
}

Deno.test("a held-back stamp is kept as stored, moves and locks, and refuses any other edit by its plugin", async () => {
  await withStamp(false, async (core, board) => {
    assertEquals(
      (await core.snapshot()).plugins?.enabled["stamps"],
      false,
      "the choice is not heard",
    );
    const before = await stampOf(core, board);
    assert(before !== undefined);
    const moved = await core.run(board, [
      { command: "board.block.move", input: { id: "s1", x: 50, y: 60 } },
      { command: "board.block.lock", input: { ids: ["s1"] } },
    ], null);
    assert(moved.ok, JSON.stringify(moved));
    const restyled = await core.run(board, [{
      command: "board.block.style",
      input: { ids: ["s1"], patch: { stamp: "thumbs_up" } },
    }], null);
    assert(!restyled.ok);
    assertEquals(restyled.code, "not_allowed", restyled.message);
    assertStringIncludes(restyled.message, "needs the stamps plugin, which is off");
    await until(async () => (await stampOf(core, board))?.locked === true);
    const after = await stampOf(core, board);
    // Every field but the place, the lock and who last touched it is the stored one.
    const kept = { x: 0, y: 0, locked: undefined, lockedBy: undefined, edited: undefined };
    assertEquals({ ...after, ...kept }, { ...before, ...kept });
    assertEquals(after?.style, STAMP.style, "which stamp it is never changed");
    assertEquals([after?.x, after?.y], [50, 60]);
  });
});

Deno.test("a held-back stamp cannot be made, and its plugin cannot be turned on", async () => {
  await withStamp(false, async (core, board) => {
    const second = { ...STAMP, id: "s2", x: 100 };
    const made = await core.run(
      board,
      [{ command: "board.block.add", input: { block: second } }],
      null,
    );
    assert(!made.ok, "a new stamp is refused");
    assertStringIncludes(made.message, "stamps");
    const error = await assertRejects(() =>
      core.runCommand("app.plugin.set", { name: "stamps", value: "on" })
    );
    assert(isNotoriousError(error, "plugin.unreleased"), String(error));
    assertEquals((await core.openBoard(board)).blocks.map((block) => block.id), ["s1"]);
  });
});

Deno.test("with the developer switch the stored choice counts and the stamp is edited", async () => {
  await withStamp(true, async (core, board) => {
    assertEquals((await core.snapshot()).plugins?.enabled["stamps"], true, "the choice counts");
    const restyled = await core.run(board, [{
      command: "board.block.style",
      input: { ids: ["s1"], patch: { stamp: "thumbs_up" } },
    }], null);
    assert(restyled.ok, JSON.stringify(restyled));
  });
});
