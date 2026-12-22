/**
 * @module
 * The shipped core with the Every kind rows held (ADR-0421, docs/mvp.md section 8, #1787), end to
 * end with its real workers: Layout, Flip, Select similar, Reset default style and the two preset
 * rows are absent from the registry and from an agent's tools, and a board whose blocks a layout
 * placed and a flip mirrored, and a vault that holds a style preset, still open as stored, move,
 * resize and edit what remains, export and open again. A hold takes away the way to write these,
 * never a stored byte.
 */
import "#every-plugin-model";
import { ARRANGING_CORE } from "#arranging-core";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { present } from "#test-kit";
import {
  ask,
  askBoard,
  command,
  cursorNow,
  follow,
  nextEvent,
  openVaultOf,
  recordOf,
  send,
  treeChangeOf,
} from "../testing.ts";

/**
 * The commands the held rows own, by the name an agent calls them with.
 */
const HELD = [
  "board.block.layout",
  "board.block.flip",
  "board.selection.similar",
] as const;

/**
 * The device state each temporary folder's cores share.
 */
const DEVICES = new Map<string, MemoryAppState>();

/**
 * Starts a core on `root` with the arranging, shapes and templates plugins on: the shipped core,
 * which holds every feature the table holds, or a development one that opens them (`open`).
 */
function startCore(root: string, open: boolean): Promise<AppCore> {
  // The same device opens the vault again, so it is admitted to it.
  const appState = DEVICES.get(root) ?? new MemoryAppState();
  DEVICES.set(root, appState);
  return AppCore.start(
    {
      ...ARRANGING_CORE,
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginDefaults: "public",
      plugins: "arranging,shapes,templates",
      ...(open ? { unreleasedPlugins: true } : {}),
    },
    () => newId(),
  );
}

/**
 * Runs `run` on a core of `open` or held features, with a bridge to it, closed after.
 */
async function withCoreOn(
  root: string,
  open: boolean,
  run: (core: AppCore, bridge: PageBridge) => Promise<void>,
): Promise<void> {
  const core = await startCore(root, open);
  const bridge = new PageBridge(core);
  try {
    await run(core, bridge);
  } finally {
    bridge.close();
    await core.close();
  }
}

/**
 * Runs `body` with a temporary folder, removed after.
 */
async function withRoot(body: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-held-every-kind-" });
  try {
    await body(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A shape on a layout's grid.
 */
function shape(id: string, x: number, y: number) {
  const block = { id, kind: "shape", x, y, w: 200, h: 120, text: `Step ${id}` };
  return { command: "board.block.add", input: { block } };
}

/**
 * Sends `commands` to `board` as the page does and waits for the change to reach it.
 */
async function runOn(bridge: PageBridge, board: string, commands: unknown[]): Promise<void> {
  const cursor = await cursorNow(bridge);
  const done = await ask(bridge, { type: "board.run", board, commands, note: null });
  assertEquals(done["ok"], true, JSON.stringify(done));
  await nextEvent(bridge, cursor, "board.patch");
}

/**
 * Makes the vault a person with an older, open build left: four shapes a grid layout placed, two of
 * them flipped, and a style preset. Answers the vault's path and the board's id.
 */
async function makeVault(root: string): Promise<{ path: string; board: string }> {
  // An open build lays four shapes out, flips two, and saves a preset, then closes.
  let made = { path: "", board: "" };
  await withCoreOn(root, true, async (core, bridge) => {
    // The vault and the board first, then the shapes, then the layout and the flips in one run.
    const created = await ask(
      bridge,
      command("app.vault.create", { name: "Plan", location: join(root, "Documents") }),
    );
    const tree = await askBoard(bridge, { name: "Flow" });
    const board = present(treeChangeOf(tree).board, "the new board");
    await follow(bridge, `board/${board}`);
    await runOn(bridge, board, [
      shape("s0", 0, 0),
      shape("s1", 10, 10),
      shape("s2", 20, 20),
      shape("s3", 30, 30),
    ]);
    await runOn(bridge, board, [
      { command: "board.block.layout", input: { ids: ["s0", "s1", "s2", "s3"], engine: "grid" } },
      { command: "board.block.flip", input: { ids: ["s0"], axis: "horizontal" } },
      { command: "board.block.flip", input: { ids: ["s3"], axis: "vertical" } },
    ]);
    const laid = (await core.openBoard(board)).blocks;
    assertEquals(
      laid.find((one) => one.id === "s0")?.flipX,
      true,
      `the open build flips: ${JSON.stringify(laid)}`,
    );
    assert(laid.some((one) => one.x !== 0 || one.y !== 0), "the open build lays out");
    const style = { fill: "yellow" };
    await core.runCommand("vault.style.preset.save", {
      id: "p1",
      name: "Calm",
      kind: "sticky",
      style,
    });
    made = { path: openVaultOf(created).path, board };
  });
  return made;
}

Deno.test("held: the registry lacks the rows and keeps the commands beside them", async () => {
  await withRoot(async (root) => {
    await withCoreOn(root, false, (core) => {
      for (const name of HELD) assertEquals(core.commands.get(name), undefined, name);
      for (const name of ["board.block.move", "board.block.resize", "board.block.add"]) {
        assert(core.commands.get(name) !== undefined, `${name} stays`);
      }
      // The same core opened by the developer switch has them: the controls above could fail.
      return Promise.resolve();
    });
    await withCoreOn(root, true, (core) => {
      for (const name of HELD) assert(core.commands.get(name) !== undefined, `${name} open`);
      return Promise.resolve();
    });
  });
});

Deno.test("held: a laid out, flipped board moves, resizes, exports and reopens", async () => {
  await withRoot(async (root) => {
    const { path, board } = await makeVault(root);
    const stored = new Map<string, string>();
    await withCoreOn(root, false, async (core, bridge) => {
      await ask(bridge, command("app.vault.open", { path }));
      await follow(bridge, `board/${board}`);
      const opened = (await core.openBoard(board)).blocks;
      assertEquals(opened.map((one) => one.id).sort(), ["s0", "s1", "s2", "s3"]);
      assertEquals(opened.find((one) => one.id === "s0")?.flipX, true, "the flip opens as stored");
      assertEquals(opened.find((one) => one.id === "s3")?.flipY, true);
      for (const one of opened) stored.set(one.id, JSON.stringify([one.x, one.y, one.flipX]));
      // What remains edits: move, resize and rename beside the flipped ones.
      await runOn(bridge, board, [
        { command: "board.block.move", input: { id: "s1", x: 300, y: 20 } },
        { command: "board.block.resize", input: { id: "s2", w: 260, h: 140 } },
        { command: "board.block.rename", input: { id: "s2", title: "Kept" } },
      ]);
      const edited = (await core.openBoard(board)).blocks;
      assertEquals([
        edited.find((one) => one.id === "s1")?.x,
        edited.find((one) => one.id === "s1")?.y,
      ], [
        300,
        20,
      ]);
      assertEquals(edited.find((one) => one.id === "s2")?.w, 260);
      assertEquals(edited.find((one) => one.id === "s0")?.flipX, true, "the flip is untouched");
      // A held command is refused and changes nothing.
      const refused = await send(bridge, {
        type: "board.run",
        board,
        commands: [{ command: "board.block.flip", input: { ids: ["s1"], axis: "horizontal" } }],
        note: null,
      });
      const answer = refused.ok ? recordOf(refused.value) : {};
      assert(Object.keys(answer).length > 0, "the refusal came back as an answer");
      assertFalse(answer["ok"] === true, "a held flip does not run");
      assertEquals(
        (await core.openBoard(board)).blocks.find((one) => one.id === "s1")?.flipX,
        undefined,
      );
      const out = join(root, "Exports");
      await Deno.mkdir(out);
      const canvas = await ask(
        bridge,
        command("app.board.export", { board, format: "canvas", folder: out }),
      );
      assertEquals(canvas["written"], ["Flow.canvas"]);
      assertEquals(JSON.parse(await Deno.readTextFile(join(out, "Flow.canvas"))).nodes.length, 4);
      // Closing the vault saves every board; opening it again reads them as stored.
      await ask(
        bridge,
        command("app.vault.create", { name: "Other", location: join(root, "Documents") }),
      );
      await ask(bridge, command("app.vault.open", { path }));
      const again = (await core.openBoard(board)).blocks;
      assertEquals(again.find((one) => one.id === "s0")?.flipX, true);
      assertEquals(again.find((one) => one.id === "s3")?.flipY, true);
      assertEquals(again.find((one) => one.id === "s1")?.x, 300);
      assertEquals(again.find((one) => one.id === "s2")?.w, 260);
    });
  });
});

Deno.test("held: a vault with a style preset opens with it and agents still run it", async () => {
  await withRoot(async (root) => {
    const { path } = await makeVault(root);
    await withCoreOn(root, false, async (core, bridge) => {
      const opened = await ask(bridge, command("app.vault.open", { path }));
      assert(JSON.stringify(opened).includes("Calm"), "the preset is there when the vault opens");
      assertEquals(core.commands.get("app.selection.apply_style_preset"), undefined);
      assertEquals(core.commands.get("app.selection.save_style_preset"), undefined);
      const listed = await core.runCommand("vault.style.preset.list", {});
      assert(JSON.stringify(listed).includes("Calm"), "an agent's list still finds it");
      assert(
        JSON.stringify(listed).includes("p1"),
        `and lists its id before the removal: ${JSON.stringify(listed).slice(0, 300)}`,
      );
      await core.runCommand("vault.style.preset.remove", { id: "p1" });
      // The id was in the list before, so its absence now is the removal and not an empty list.
      const after = await core.runCommand("vault.style.preset.list", {});
      assertFalse(JSON.stringify(after).includes("Calm"), "and it removes");
    });
  });
});
