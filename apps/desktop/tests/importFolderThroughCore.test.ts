/**
 * A folder a 0.16.0 build exported comes across into a format 3 vault end to end (#1663): the
 * page's own import steps (`@notorious/app/importFolder`) through the page's bridge to the real
 * core, each block added as the page's import adds it. The fixture is a real export of that build (`packages/app/tests/fixtures/export016`). Its
 * boards are made, every block lands, the picture is stored in this vault and reads back byte for
 * byte, and the table's row file is this vault's own.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { Bridge, PendingRequests } from "@notorious/app/coreClient";
import {
  assetsNeeded,
  base64ToBytes,
  bytesToBase64,
  exportedBoards,
  exportedCopy,
  type FolderFile,
  storeAssets,
  withStoredAssets,
} from "@notorious/app/importFolder";
import { type ImportedBlock, importJsonCanvas } from "@notorious/model/import";
import { MemoryAppState, newId } from "@notorious/vault";
import { runBoardCommand } from "./projectKit.ts";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";
import { AppCore, composeWorkerEntries, PageBridge } from "@notorious/core";
import { removeWithRetry } from "#test-kit";

// The board workers start from the app's entries, which join every plugin's model part, as the
// app's core starts them.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

const FOLDER = new URL(
  "../../../packages/app/tests/fixtures/export016/Owner vault/",
  import.meta.url,
);

/**
 * Every file of `folder` as the folder dialog hands it over.
 */
async function folderFiles(folder: string, prefix = ""): Promise<FolderFile[]> {
  const files: FolderFile[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const full = join(folder, entry.name);
    if (entry.isDirectory) files.push(...await folderFiles(full, path));
    else files.push({ path, size: (await Deno.stat(full)).size, read: () => Deno.readFile(full) });
  }
  return files;
}

/**
 * A record of `value`'s own fields, or an empty one.
 */
function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? { ...value } : {};
}

/**
 * The `board.block.add` calls the page's import makes for `blocks` (its own calls are proved in
 * the app's tests): each block with its picture and table data whole.
 */
function addCommands(blocks: readonly ImportedBlock[]) {
  return blocks.map((block, index) => ({
    command: "board.block.add",
    input: {
      block: {
        id: `b${String(index).padStart(12, "0")}`,
        kind: block.kind,
        x: block.x,
        y: block.y,
        w: block.w,
        h: block.h,
        title: block.title,
        ...(block.text === "" ? {} : { text: block.text }),
        ...(block.image === undefined ? {} : { image: block.image }),
        ...(block.table === undefined ? {} : { table: block.table }),
      },
    },
  }));
}

/**
 * The board's blocks once the core's view holds `count` of them, waiting for it to catch up.
 */
async function blocksWhenCaughtUp(core: AppCore, board: string, count: number) {
  let blocks = (await core.openBoard(board)).blocks;
  for (let tries = 0; tries < 100 && blocks.length < count; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    blocks = (await core.openBoard(board)).blocks;
  }
  return blocks;
}

Deno.test("import folder through the core: a 0.16.0 export's board, picture and row file land in a format 3 vault", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-import-folder-" }));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    pluginCommands: CORE_PLUGIN_PACKAGES,
    // The tables plugin is held back from the public alpha (ADR-0403).
    unreleasedPlugins: true,
    boardWorker: BOARD_WORKER_URL,
  }, () => newId());
  const page = new PageBridge(core);
  const bridge = new Bridge({
    notoriousRequest: (message) => page.receive(message),
    notoriousEvents: (cursor) => page.next(cursor),
  }, { pending: new PendingRequests({ read: () => null, write: () => {} }) });
  try {
    await core.runCommand("app.vault.create", { name: "New vault", location: root });
    const files = await folderFiles(fromFileUrl(FOLDER));
    const plan = exportedBoards(files);
    assert(plan.ok);
    const canvas = plan.canvases.find((file) => file.path === "Trip/Plan.canvas");
    assert(canvas !== undefined);
    const read = importJsonCanvas(new TextDecoder().decode(await canvas.read()));
    assert(read.ok);
    const byPath = new Map(files.map((file) => [file.path, file]));
    // The page's stores: the bridge's own calls to the core.
    const stored = await storeAssets(
      assetsNeeded(read.blocks),
      (asset) => exportedCopy(byPath, canvas.path, asset),
      {
        picture: (bytes) => bridge.call("image.store", { data: bytesToBase64(bytes) }),
        rowFile: (bytes, name) => bridge.call("file.store", { data: bytesToBase64(bytes), name }),
      },
      { spent: 0 },
    );
    const pointed = withStoredAssets(read, stored);
    assertEquals(pointed.missing, 0);
    const board = String(fieldsOf(await runBoardCommand(core, { name: "Plan" }))["board"]);
    // Each block as the page's import adds it (its calls are proved in the app's own tests).
    const commands = addCommands(pointed.result.blocks);
    const ran = await bridge.call("board.run", { board, commands, note: null, import: true });
    assertEquals(fieldsOf(ran)["ok"], true, JSON.stringify(ran).slice(0, 400));
    // The board holds every block, the picture is this vault's and reads back as exported.
    const blocks = await blocksWhenCaughtUp(core, board, 6);
    assertEquals(blocks.map((block) => block.kind).sort(), [
      "frame",
      "image",
      "note",
      "shape",
      "sticky",
      "table",
    ]);
    const image = blocks.find((block) => block.kind === "image")?.image;
    assert(image !== undefined);
    const original = await Deno.readFile(
      new URL(`Trip/images/${read.blocks.find((block) => block.image)?.image?.asset}`, FOLDER),
    );
    assertEquals(base64ToBytes((await core.readImage(image.asset)).data), original);
    const table = blocks.find((block) => block.kind === "table")?.table;
    assertEquals(table?.rows.map((row) => row.cells["name"]), ["Kyoto", "Osaka"]);
    assertEquals(table?.rows[0]?.files?.[0]?.name, "booking.txt");
  } finally {
    bridge.stop();
    page.close();
    await core.close();
    await removeWithRetry(root);
  }
});
