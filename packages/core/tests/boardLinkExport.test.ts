/**
 * @module
 * Board links in the core's exports (ADR-0072, #416): a board's card names its linked board's
 * `.canvas` file, a project's export writes the boards its cards link to beside it so every link
 * opens in the exported folder, a deleted board's card is written as text, and Markdown lists
 * the linked boards by name.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";

/**
 * A core with a vault holding Japan (Planning, and Kyoto inside it with Temples), Loose in no
 * project and Old, then deleted; Planning holds a card for Temples, one for Loose and one for
 * Old. Answers the folder to export into.
 */
async function withLinks(
  run: (core: AppCore, out: string, japan: string, planning: string) => Promise<void>,
) {
  // A vault in a folder of its own, and a folder beside it to export into.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-link-export-" }));
  const out = join(root, "Exports");
  await Deno.mkdir(out);
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const japan = present((await core.createProject("Japan", null)).created, "Japan");
    const kyoto = present((await core.createProject("Kyoto", japan)).created, "Kyoto");
    const planning = present((await core.createBoard("Planning", japan)).board, "Planning");
    const temples = present((await core.createBoard("Temples", kyoto)).board, "Temples");
    const loose = present((await boardInProject(core, "Loose")).board, "Loose");
    const old = await boardInProject(core, "Old");
    // Planning's cards, then Old goes to Recently deleted.
    const card = (id: string, x: number, target: string) => ({
      command: "board.block.add",
      input: { block: { id, kind: "boardLink", x, y: 0, w: 320, h: 220, target } },
    });
    const added = await core.run(planning, [
      card("l1", 0, temples),
      card("l2", 400, loose),
      card("l3", 800, present(old.board, "Old")),
    ], null);
    assert(added.ok);
    // The core's own view of the board takes the change a moment after the board made it.
    await until(async () => (await core.openBoard(planning)).blocks.length === 3);
    await core.remove(present(old.created, "Old"), null);
    await run(core, out, japan, planning);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The `file` or `text` of each node of a JSON Canvas file, in order.
 */
async function nodesOf(path: string): Promise<string[]> {
  const canvas: unknown = JSON.parse(await Deno.readTextFile(path));
  const nodes = typeof canvas === "object" && canvas !== null ? Reflect.get(canvas, "nodes") : [];
  const list: readonly unknown[] = Array.isArray(nodes) ? nodes : [];
  return list.map((node) => {
    const file: unknown = typeof node === "object" && node !== null
      ? Reflect.get(node, "file")
      : "";
    const text: unknown = typeof node === "object" && node !== null
      ? Reflect.get(node, "text")
      : "";
    return typeof file === "string" ? file : String(text);
  });
}

Deno.test("board link export: a project writes the boards its cards link to beside it", async () => {
  await withLinks(async (core, out, japan) => {
    const result = await core.exportProject(japan, "canvas", out);
    assertEquals(result.written.toSorted(), [
      "Japan/Kyoto/Temples.canvas",
      "Japan/Loose.canvas",
      "Japan/Planning.canvas",
    ]);
    // Each link names its board's file from the export's own folder; a deleted board is text.
    const nodes = await nodesOf(join(out, "Japan", "Planning.canvas"));
    assertEquals(nodes, ["Kyoto/Temples.canvas", "Loose.canvas", "This board was deleted (Old)"]);
  });
});

Deno.test("board link export: one board names its linked boards' files, and Markdown lists them", async () => {
  await withLinks(async (core, out, _japan, planning) => {
    const canvas = await core.exportBoard(planning, "canvas", out);
    assertEquals(canvas.written, ["Planning.canvas"]);
    assertEquals(await nodesOf(join(out, "Planning.canvas")), [
      "Temples.canvas",
      "Loose.canvas",
      "This board was deleted (Old)",
    ]);
    const markdown = await core.exportBoard(planning, "markdown", join(out));
    assertEquals(markdown.written, ["Linked boards.md"]);
    assertEquals(
      await Deno.readTextFile(join(out, "Linked boards.md")),
      "# Linked boards\n\n- [Temples](Temples.md)\n- [Loose](Loose.md)\n- This board was deleted (Old)",
    );
  });
});

/**
 * Waits until `ready` holds, or fails after `ms`.
 */
async function until(ready: () => Promise<boolean>, ms = 5_000): Promise<void> {
  const started = Date.now();
  while (!(await ready())) {
    if (Date.now() - started > ms) throw new Error("timed out");
    await new Promise((done) => setTimeout(done, 25));
  }
}
