/**
 * @module
 * A vault made with every held feature still opens and exports as it was written (#1911, E7,
 * ADR-0421): a development run, with the developer switch, writes a board holding what the alpha
 * holds back (an outline past the reference whiteboard's nine basic shapes, a line that flows, a
 * reaction on a block), and the public build, with no switch, opens the same vault and reads the
 * same blocks, exports the same files with the same bytes and leaves every change file as it found
 * it. Holding a feature back changes what a person is offered, never what a vault keeps.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { delay } from "@notorious/common";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * The outline the alpha holds back that the board draws: a BPMN task, outside the reference
 * whiteboard's nine.
 */
const HELD_OUTLINE = "bpmn_task";

/**
 * Thumbs up, the one emoji a reaction is made of.
 */
const THUMBS_UP = "\u{1F44D}";

/**
 * A core composed as the app composes it, the public build's defaults, with the developer switch
 * when `open` is set.
 */
async function startCore(root: string, open: boolean): Promise<AppCore> {
  return await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginDefaults: "public",
      plugins: "connectors shapes stickies presence",
      ...(open ? { unreleasedPlugins: true } : {}),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
}

/**
 * Waits for the core's own view of the board to hold `count` blocks.
 */
async function blocksArrive(core: AppCore, board: string, count: number): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if ((await core.openBoard(board)).blocks.length === count) return;
    await delay(50);
  }
  throw new Error("the board did not arrive");
}

/**
 * What a person takes out and what the core reads: the board's blocks and lines as JSON, then the text of
 * every file of a Canvas and a Markdown export.
 */
async function whatIsRead(core: AppCore, board: string, folder: string): Promise<string[]> {
  const opened = await core.openBoard(board);
  const out = join(folder, "out");
  await Deno.mkdir(out, { recursive: true });
  const canvas = await core.exportBoard(board, "canvas", out);
  const markdown = await core.exportBoard(board, "markdown", out);
  const files = [...canvas.written, ...markdown.written];
  const texts = await Promise.all(files.map((file) => Deno.readTextFile(join(out, file))));
  await Deno.remove(out, { recursive: true });
  return [JSON.stringify({ blocks: opened.blocks, connectors: opened.connectors }), ...texts];
}

/**
 * Every change file under a vault folder with its bytes, by its path from the vault.
 */
async function changeFiles(vault: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const walk = async (folder: string): Promise<void> => {
    for await (const entry of Deno.readDir(folder)) {
      const path = join(folder, entry.name);
      if (entry.isDirectory) await walk(path);
      else if (path.replaceAll("\\", "/").includes("/changes/")) {
        const bytes = await Deno.readFile(path);
        found.set(path.slice(vault.length), Array.from(bytes).join(","));
      }
    }
  };
  await walk(vault);
  return found;
}

/**
 * Runs `body` on a core that is closed after it, with the developer switch when `open` is set.
 */
async function withCore<T>(
  root: string,
  open: boolean,
  body: (core: AppCore) => Promise<T>,
): Promise<T> {
  const core = await startCore(root, open);
  try {
    return await body(core);
  } finally {
    await core.close();
  }
}

/**
 * Runs `body` in a new folder that is removed after it.
 */
async function inFolder(prefix: string, body: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix }));
  try {
    await body(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A development run makes the vault and a board holding every held feature, and answers the
 * board's id with what the run reads back.
 */
async function writeHeldBoard(root: string): Promise<{ board: string; read: string[] }> {
  return await withCore(root, true, async (core) => {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const board = present((await boardInProject(core, "Trip")).board, "Trip");
    const block = (id: string, kind: string, x: number, extra: object = {}) => ({
      command: "board.block.add",
      input: { block: { id, kind, x, y: 0, w: 220, h: 140, ...extra } },
    });
    const run = await core.run(board, [
      block("s1", "sticky", 0, { text: "Shipped" }),
      block("p1", "shape", 400, { text: "Review", style: { shape: HELD_OUTLINE } }),
      { command: "board.connector.add", input: { id: "c1", from: "s1", to: "p1" } },
      { command: "board.connector.style", input: { ids: ["c1"], patch: { flow: "forward" } } },
      { command: "board.block.react", input: { id: "s1", emoji: THUMBS_UP, on: true } },
    ], null);
    assert(run.ok, JSON.stringify(run));
    await blocksArrive(core, board, 2);
    const read = await whatIsRead(core, board, root);
    assert(read[0]?.includes(HELD_OUTLINE), "the held outline is stored");
    assert(read[0]?.includes(THUMBS_UP), "the reaction is stored");
    assert(read[0]?.includes("forward"), "the flow is stored");
    return { board, read };
  });
}

Deno.test("a vault made with every held feature opens and exports byte for byte in the public build", async () => {
  await inFolder("notorious-held-bytes-", async (root) => {
    const vault = join(root, "My vault");
    const { board, read } = await writeHeldBoard(root);
    const written = await changeFiles(vault);
    assert(written.size > 0, "the vault holds its change files");
    // The public build, with no switch, opens the same vault.
    await withCore(root, false, async (core) => {
      await core.openVault(vault);
      await blocksArrive(core, board, 2);
      assertEquals(await whatIsRead(core, board, root), read, "the same blocks, the same files");
    });
    assertEquals(await changeFiles(vault), written, "every change file is as it was written");
  });
});

Deno.test("the public build refuses a held outline and a reaction on a board, and writes neither", async () => {
  await inFolder("notorious-held-refuse-", async (root) => {
    await withCore(root, false, async (core) => {
      await core.runCommand("app.vault.create", { name: "My vault", location: root });
      const board = present((await boardInProject(core, "Trip")).board, "Trip");
      const added = await core.run(board, [{
        command: "board.block.add",
        input: { block: { id: "p1", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "Box" } },
      }], null);
      assert(added.ok, JSON.stringify(added));
      await blocksArrive(core, board, 1);
      // A switch into a held outline is the shapes plugin's own refusal, told as held back.
      const switched = await core.run(board, [
        { command: "board.shape.switch", input: { ids: ["p1"], shape: HELD_OUTLINE } },
      ], null);
      assert(!switched.ok, "a held outline is not written");
      assertStringIncludes(switched.message, "is held back until a later release");
      const reacted = await core.run(board, [
        { command: "board.block.react", input: { id: "p1", emoji: THUMBS_UP, on: true } },
      ], null);
      assert(!reacted.ok);
      assertStringIncludes(reacted.message, "held back until a later release (feature.unreleased)");
      // Nothing of either was written: the block is as it was added.
      const [block] = (await core.openBoard(board)).blocks;
      assertFalse(JSON.stringify(block).includes(HELD_OUTLINE), "the outline was not written");
      assertEquals(Reflect.get(block ?? {}, "reactions"), undefined);
    });
  });
});
