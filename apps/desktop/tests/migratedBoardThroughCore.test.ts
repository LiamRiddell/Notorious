/**
 * @module
 * The review vault's moved board through the core as the app composes it (parity_23): a board
 * written before `boxes` has the words of every block found in the same run, and the words of
 * blocks that arrive after an earlier open are found on the next open, with no restart. The
 * positions are held by `packages/vault/tests/parityBoxes.test.ts`. The evidence is the byte copy
 * `packages/vault/tests/fixtures/parityVault3`.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { SEARCH_RESULTS, type SearchResults } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries, PageBridge } from "@notorious/core";
import { ask } from "@notorious/core/testing";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";
import { removeWithRetry, renameWithRetry } from "#test-kit";

composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * The review vault's board "Untitled board 2".
 */
const BOARD = "01M7V30F3Z85AHRKFMMV57WPK9";

/**
 * Copies every file of `from` into `to`.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) await copyFolder(source, target);
    else await Deno.copyFile(source, target);
  }
}

/**
 * Runs `run` on a core as the app composes it, its search index kept in `searchFolder`.
 */
async function withCore(
  root: string,
  searchFolder: string,
  run: (core: AppCore, bridge: PageBridge) => Promise<void>,
): Promise<void> {
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginCommands: CORE_PLUGIN_PACKAGES,
      unreleasedPlugins: true,
      boardWorker: BOARD_WORKER_URL,
      searchFolder,
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await run(core, bridge);
  } finally {
    bridge.close();
    await core.close();
  }
}

/**
 * The ids the page's search finds for `query`, once the index has read every change.
 */
async function found(core: AppCore, bridge: PageBridge, query: string): Promise<string[]> {
  await core.searchIdle();
  const answer = await ask(bridge, { type: "search.query", query, limit: 20 });
  const results: SearchResults = SEARCH_RESULTS.read(answer, "search");
  return results.hits.map((hit) => hit.id);
}

/**
 * Moves the board's change files after the third into `held`, as a build that refused them saw it,
 * and back again after the next open.
 */
async function holdLaterChanges(changes: string, held: string): Promise<() => Promise<void>> {
  await Deno.mkdir(held);
  const moved: { readonly device: string; readonly name: string }[] = [];
  for await (const device of Deno.readDir(changes)) {
    for await (const file of Deno.readDir(join(changes, device.name))) {
      if (file.name <= "000003.chg") continue;
      await renameWithRetry(join(changes, device.name, file.name), join(held, file.name));
      moved.push({ device: device.name, name: file.name });
    }
  }
  return async () => {
    for (const { device, name } of moved) {
      await renameWithRetry(join(held, name), join(changes, device, name));
    }
  };
}

Deno.test("a moved board from before boxes is searchable in the same run, and again once the rest of its changes arrive", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-moved-board-" }));
  try {
    const folder = join(root, "Parity vault 3");
    await copyFolder(
      fromFileUrl(new URL("../../../packages/vault/tests/fixtures/parityVault3/", import.meta.url)),
      folder,
    );
    const searchFolder = join(root, "search");
    await Deno.mkdir(searchFolder);
    const changes = join(folder, "docs", BOARD, "changes");
    const restore = await holdLaterChanges(changes, join(root, "held"));
    // The first open reads a board with only its first changes, and keeps what search read.
    await withCore(root, searchFolder, async (core, bridge) => {
      await core.openVault(folder);
      assertEquals(await found(core, bridge, "Ship"), ["b1zm25p4qrwge"]);
      assertEquals(await found(core, bridge, "example"), []);
    });
    // The rest arrive: the next open reads the board again from the version it kept, with no
    // restart and no index rebuilt by hand, and every block's words are found.
    await restore();
    await withCore(root, searchFolder, async (core, bridge) => {
      await core.openVault(folder);
      assertEquals(await found(core, bridge, "Ship"), ["b1zm25p4qrwge"]);
      assertEquals(await found(core, bridge, "example"), ["bt1omq5951rih"]);
    });
    // A third open changes nothing: the board is found from what the second open saved.
    await withCore(root, searchFolder, async (core, bridge) => {
      await core.openVault(folder);
      assertEquals(await found(core, bridge, "Ship"), ["b1zm25p4qrwge"]);
      assertEquals(await found(core, bridge, "example"), ["bt1omq5951rih"]);
    });
  } finally {
    await removeWithRetry(root);
  }
});
