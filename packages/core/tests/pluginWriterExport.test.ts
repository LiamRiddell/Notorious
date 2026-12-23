/**
 * @module
 * A kind's writer that throws (a plugin package's model part, #1590, ADR-0368) refuses the export
 * whole as a typed error, before anything is written: the folder stays empty, nothing is half
 * written, and the core is not stopped. A stand-in for the stamps plugin's part is joined here,
 * since no core package may import a plugin package; its writers throw.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { Board } from "@notorious/model";
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { isNotoriousError } from "@notorious/validation/errors";
import { exportCollectionToFolder } from "../src/exportThread.ts";
import { removeWithRetry } from "#test-kit";

/**
 * Throws as a broken writer of a plugin's would.
 */
function broken(): never {
  throw new TypeError("a broken writer");
}

const THROWING_STAMP = defineBlock({
  ...BLOCK_DEFINITIONS.textBlock,
  kind: "stamp",
  noun: { bare: "stamp", indefinite: "a stamp", plural: "stamps" },
  formats: {
    jsonCanvas: { write: broken, read: () => null },
    markdown: { section: "Stamps", entry: broken },
    csv: { columns: ["stamp"], row: broken },
  },
});

assertEquals(
  joinModelParts([{
    plugin: "stamps",
    release: "0.15.0",
    version: 1,
    blockKinds: ["stamp"],
    commands: { names: [], prefixes: [] },
    kinds: [THROWING_STAMP],
    migrations: [],
  }]),
  [],
);

Deno.test("a writer that throws refuses the export whole, typed, and writes nothing", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-writer-" }));
  try {
    const board = Board.create();
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180, text: "kept" });
    board.addBlock({ id: "s1", kind: "stamp", x: 400, y: 0, w: 48, h: 48 });
    const blocks = [...board.blocks().values()];
    const at = { folders: [], board: { name: "Trip", blocks, connectors: [], results: new Map() } };
    for (const format of ["markdown", "canvas", "csv"] as const) {
      const error = await assertRejects(() => exportCollectionToFolder("Trip", [at], format, root));
      assertEquals(isNotoriousError(error), true, format);
      assertEquals([...Deno.readDirSync(root)], [], `${format}: nothing is written`);
    }
  } finally {
    await removeWithRetry(root);
  }
});
