/**
 * @module
 * The plugins that are on reach every board worker (#1562, ADR-0358): the core's plugin settings
 * tell the pool at start and after every change, the pool sends the set with every board it opens
 * and to every worker when it changes, and the board worker reads it whole, refusing a hostile list
 * without stopping the pool or the boards open on it.
 */
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { newId } from "@notorious/vault";
import { BoardPool, startBoardWorker } from "../src/boardPool.ts";
import { PluginSettings } from "../src/pluginSettings.ts";

/**
 * A new board's state, as the vault worker hands it over.
 */
const EMPTY_BOARD = Board.create().document.exportSince(null);

Deno.test("the plugin settings tell the pool the plugins that are on, at once and after each change", () => {
  const settings = new PluginSettings(true);
  const told: (readonly string[])[] = [];
  let changes = 0;
  settings.follow({
    usePlugins: (enabled) => {
      told.push(enabled);
      return Promise.resolve();
    },
  }, () => void changes++);
  // The public build: notes and the shipped plugins on, a held one off (ADR-0424).
  assert(told[0]?.includes("notes") && told[0]?.includes("groups"), "the public build");
  assert(!told[0]?.includes("tables"), "a held plugin is off");
  assert(!told[0]?.includes("diagrams"), "diagrams are held back for quality (ADR-0549)");
  settings.host.set("groups", false);
  assert(!told.at(-1)?.includes("groups"), "turning groups off is told");
  settings.host.set("groups", true);
  assert(told.at(-1)?.includes("groups"), "and on again");
  assertEquals(changes, 2);
});

Deno.test("a board worker opens a board with the plugins, hears a new set, and refuses a hostile one", async () => {
  const pool = await BoardPool.start(1, startBoardWorker, { spare: false });
  try {
    await pool.usePlugins(["notes", "tables"]);
    const board = newId();
    await pool.open(board, EMPTY_BOARD, new MessageChannel().port2);
    assert(pool.isOpen(board));
    // A new set reaches the open board's worker, and a hostile one is refused there and logged,
    // with the pool and the board still working.
    await pool.usePlugins(["notes"]);
    await pool.usePlugins(["<script>alert(1)</script>", "__proto__"]);
    await pool.usePlugins(Array.from({ length: 100 }, () => "tables"));
    const second = newId();
    await pool.usePlugins(["notes", "frames"]);
    await pool.open(second, EMPTY_BOARD, new MessageChannel().port2);
    assert(pool.isOpen(board) && pool.isOpen(second));
  } finally {
    await pool.close();
  }
});

Deno.test("a worker restarted after a failure opens its boards again with the plugins that are on", async () => {
  const pool = await BoardPool.start(1, startBoardWorker, { spare: false });
  try {
    await pool.usePlugins(["notes", "tables"]);
    const board = newId();
    await pool.open(board, EMPTY_BOARD, new MessageChannel().port2);
    assertEquals(await pool.restartWorkerOf(board), [board]);
    await pool.open(board, EMPTY_BOARD, new MessageChannel().port2);
    assert(pool.isOpen(board));
  } finally {
    await pool.close();
  }
});
