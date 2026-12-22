/**
 * @module
 * A vault written while mind maps and Mermaid diagrams were on opens, shows and exports the same
 * when they are held back for quality (ADR-0549, quality-plan.md section 4): the shapes and lines
 * of a mind map keep their marks, the diagram keeps its source, an export writes the same bytes,
 * and a hostile call for what is held back is refused and changes nothing. The first core is a
 * development run with the developer switch, as the person who wrote the content had; the second
 * is the public build, which holds both back.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { delay } from "@notorious/common";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { boardInProject } from "./projectKit.ts";

/**
 * A mind map of a root and one branch, joined by a line, and a diagram, as the held features
 * wrote them.
 */
const BLOCKS = [
  {
    id: "root",
    kind: "shape",
    x: 0,
    y: 0,
    w: 220,
    h: 96,
    title: "",
    text: "Central idea",
    style: { shape: "round_rectangle", mapRoot: true, mapLayout: "two_sided" },
  },
  {
    id: "branch",
    kind: "shape",
    x: 360,
    y: 0,
    w: 180,
    h: 72,
    title: "",
    text: "Branch",
    style: { shape: "round_rectangle" },
  },
  {
    id: "diagram",
    kind: "mermaid",
    x: 0,
    y: 300,
    w: 480,
    h: 220,
    title: "Costs",
    text: "flowchart LR; Costs --> Budget",
  },
];

/**
 * The files an export writes, as their text, in order.
 */
async function exported(core: AppCore, board: string, folder: string): Promise<string[]> {
  await Deno.mkdir(folder);
  const canvas = await core.exportBoard(board, "canvas", folder);
  const markdown = await core.exportBoard(board, "markdown", folder);
  return await Promise.all(
    [...canvas.written, ...markdown.written].map((file) => Deno.readTextFile(join(folder, file))),
  );
}

/**
 * Waits for the core's own view of `board` to hold `count` blocks, which it takes a moment after
 * the board made the change.
 */
async function settled(core: AppCore, board: string, count: number): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if ((await core.openBoard(board)).blocks.length === count) return;
    await delay(50);
  }
}

/**
 * What the writing core leaves: the vault's path, the board and the export it wrote.
 */
interface Written {
  readonly path: string;
  readonly board: string;
  readonly before: readonly string[];
}

/**
 * A development run with the developer switch writes the mind map and the diagram, and exports.
 */
async function writeContent(root: string): Promise<Written> {
  const writer = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
      development: true,
      unreleasedPlugins: true,
    },
    () => newId(),
  );
  try {
    // The vault, its board, then the diagrams plugin on, which the switch allows.
    await writer.runCommand("app.vault.create", { name: "My vault", location: root });
    const path = present((await writer.snapshot()).vault, "the vault").path;
    const board = present((await boardInProject(writer, "Trip")).board, "Trip");
    await writer.runCommand("app.plugin.set", { name: "diagrams", value: "on" });
    const line = { id: "line", from: "root", to: "branch", style: { shape: "elbowed" } };
    const calls = [
      ...BLOCKS.map((block) => ({ command: "board.block.add", input: { block } })),
      { command: "board.connector.add", input: line },
    ];
    const added = await writer.run(board, calls, null);
    assert(added.ok, JSON.stringify(added));
    await settled(writer, board, BLOCKS.length);
    return { path, board, before: await exported(writer, board, join(root, "before")) };
  } finally {
    await writer.close();
  }
}

/**
 * The commands a hostile caller names for what is held back, by command and by tool name.
 */
const HELD_CALLS = [
  "board.mindmap.add",
  "board_mindmap_add",
  "board.mindmap.child",
  "board.mindmap.collapse",
];

/**
 * The public build opens the vault and finds the content as it was stored.
 */
async function readContent(root: string, written: Written): Promise<void> {
  const { path, board, before } = written;
  const reader = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Reader",
      defaultLocation: root,
      pluginDefaults: "public",
      pluginCommands: CORE_PLUGIN_PACKAGES,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  try {
    await reader.runCommand("app.vault.open", { path });
    const plugins = (await reader.snapshot()).plugins;
    assert(plugins?.unreleased?.includes("diagrams"), "diagrams are held back");
    assertEquals(plugins?.enabled["diagrams"], false);
    const blocks = (await reader.openBoard(board)).blocks;
    assertEquals(blocks.map((block) => block.id).sort(), ["branch", "diagram", "root"]);
    const marked = blocks.find((block) => block.id === "root");
    assertEquals(marked?.style?.mapRoot, true, "the map's root mark is kept");
    assertEquals(marked?.style?.mapLayout, "two_sided");
    const source = blocks.find((block) => block.id === "diagram")?.text;
    assertEquals(source, "flowchart LR; Costs --> Budget", "the diagram keeps its source");
    const after = await exported(reader, board, join(root, "after"));
    assertEquals(after, before, "the same files, with the same bytes");
    assert(after.some((text) => text.includes("Central idea")), "the map is in the export");
    assert(after.some((text) => text.includes("Costs")), "the diagram is in the export");
    // Hostile: a call for a held command is refused and the board stays as it was.
    for (const command of HELD_CALLS) {
      const refused = await reader.run(board, [{ command, input: { id: "root" } }], null);
      // A held command is refused by name, as held back until a later release; the tool-style
      // name of the same command is no command at all and is refused too.
      assert(!refused.ok, command);
      if (!refused.ok && command.includes(".")) {
        assertStringIncludes(refused.message, "feature.unreleased");
      }
    }
    assertEquals((await reader.openBoard(board)).blocks.length, BLOCKS.length);
  } finally {
    await reader.close();
  }
}

Deno.test("a vault with a mind map and a diagram opens and exports the same with both held back", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-held-" }));
  try {
    await readContent(root, await writeContent(root));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
