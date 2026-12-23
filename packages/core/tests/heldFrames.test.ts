/**
 * @module
 * The shipped core with Clip contents, Fit to contents and Select contents held (ADR-0421,
 * docs/mvp.md section 8, #1787), end to end with its real workers: `board.frame.clip` and
 * `board.frame.fit` are absent from the registry (and present in a development run), and a board an
 * open build made with a clipping frame that holds a sticky opens in the held core as stored, moves
 * and resizes the frame and the sticky, exports and opens again with the clip kept, while a held
 * clip or fit is refused and changes nothing.
 */
import "#every-plugin-model";
import { FRAMES_CORE } from "#frames-core";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { present, removeWithRetry } from "#test-kit";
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

const HELD = ["board.frame.clip", "board.frame.fit"] as const;

/**
 * The device state each temporary folder's cores share, so the vault admits the same device again.
 */
const DEVICES = new Map<string, MemoryAppState>();

/**
 * Runs `run` on a core on `root` whose features are held (the shipped core) or open (`open`, a
 * development run), with a bridge to it, closed after.
 */
async function withCoreOn(
  root: string,
  open: boolean,
  run: (core: AppCore, bridge: PageBridge) => Promise<void>,
): Promise<void> {
  const appState = DEVICES.get(root) ?? new MemoryAppState();
  DEVICES.set(root, appState);
  const core = await AppCore.start(
    {
      ...FRAMES_CORE,
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginDefaults: "public",
      plugins: "frames",
      ...(open ? { unreleasedPlugins: true } : {}),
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
 * Runs `body` with a temporary folder, removed after.
 */
async function withRoot(body: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-held-frames-" });
  try {
    await body(root);
  } finally {
    await removeWithRetry(root);
  }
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
 * Makes a vault with an open build: a frame that clips and a sticky inside it. Answers the vault's
 * path and the board's id.
 */
async function makeVault(root: string): Promise<{ path: string; board: string }> {
  let made = { path: "", board: "" };
  await withCoreOn(root, true, async (core, bridge) => {
    // The vault and the board first, then the frame and its sticky, then the clip in a second run.
    const created = await ask(
      bridge,
      command("app.vault.create", { name: "Plan", location: join(root, "Documents") }),
    );
    const tree = await askBoard(bridge, { name: "Flow" });
    const board = present(treeChangeOf(tree).board, "the new board");
    await follow(bridge, `board/${board}`);
    const frame = { id: "f1", kind: "frame", x: 0, y: 0, w: 400, h: 300, title: "Stage" };
    const sticky = { id: "n1", kind: "sticky", x: 40, y: 60, w: 200, h: 200, text: "Inside" };
    await runOn(bridge, board, [
      { command: "board.block.add", input: { block: frame } },
      { command: "board.block.add", input: { block: { ...sticky, parent: "f1" } } },
    ]);
    await runOn(bridge, board, [
      { command: "board.frame.clip", input: { ids: ["f1"], clip: true } },
    ]);
    const stored = (await core.openBoard(board)).blocks.find((one) => one.id === "f1");
    assertEquals(stored?.clip, true, "the open build clips");
    made = { path: openVaultOf(created).path, board };
  });
  return made;
}

Deno.test("held: the registry lacks Clip and Fit and keeps the commands beside them", async () => {
  await withRoot(async (root) => {
    await withCoreOn(root, false, (core) => {
      for (const name of HELD) assertEquals(core.commands.get(name), undefined, name);
      for (const name of ["board.block.move", "board.block.resize", "board.frame.reorder"]) {
        assert(core.commands.get(name) !== undefined, `${name} stays`);
      }
      return Promise.resolve();
    });
    // The same core in a development run has them, so the checks above could fail.
    await withCoreOn(root, true, (core) => {
      for (const name of HELD) assert(core.commands.get(name) !== undefined, `${name} open`);
      return Promise.resolve();
    });
  });
});

Deno.test("held: a clipping frame opens, edits, exports and reopens with its clip", async () => {
  await withRoot(async (root) => {
    const { path, board } = await makeVault(root);
    await withCoreOn(root, false, async (core, bridge) => {
      await ask(bridge, command("app.vault.open", { path }));
      await follow(bridge, `board/${board}`);
      const opened = (await core.openBoard(board)).blocks;
      assertEquals(opened.find((one) => one.id === "f1")?.clip, true, "the clip opens as stored");
      assertEquals(opened.find((one) => one.id === "n1")?.parent, "f1");
      // What remains edits: move and resize the frame, and move the sticky inside it.
      await runOn(bridge, board, [
        { command: "board.block.move", input: { id: "f1", x: 100, y: 50 } },
        { command: "board.block.resize", input: { id: "f1", w: 500, h: 320 } },
        { command: "board.block.move", input: { id: "n1", x: 160, y: 120 } },
      ]);
      const edited = (await core.openBoard(board)).blocks;
      assertEquals(edited.find((one) => one.id === "f1")?.w, 500);
      assertEquals(edited.find((one) => one.id === "f1")?.clip, true, "the clip is untouched");
      // A held clip off and a held fit are refused and change nothing.
      for (
        const held of [
          { command: "board.frame.clip", input: { ids: ["f1"], clip: false } },
          { command: "board.frame.fit", input: { ids: ["f1"] } },
        ]
      ) {
        const refused = await send(bridge, {
          type: "board.run",
          board,
          commands: [held],
          note: null,
        });
        const answer = refused.ok ? recordOf(refused.value) : {};
        assert(Object.keys(answer).length > 0, "the refusal came back as an answer");
        assertFalse(answer["ok"] === true, `${held.command} does not run`);
        assertStringIncludes(JSON.stringify(answer), "feature.unreleased", held.command);
      }
      const same = (await core.openBoard(board)).blocks.find((one) => one.id === "f1");
      assertEquals([same?.clip, same?.w, same?.h], [true, 500, 320]);
      const out = join(root, "Exports");
      await Deno.mkdir(out);
      const canvas = await ask(
        bridge,
        command("app.board.export", { board, format: "canvas", folder: out }),
      );
      assertEquals(canvas["written"], ["Flow.canvas"]);
      assertEquals(JSON.parse(await Deno.readTextFile(join(out, "Flow.canvas"))).nodes.length, 2);
      const exportedFrame = (await core.openBoard(board)).blocks.find((one) => one.id === "f1");
      assertEquals(exportedFrame?.clip, true, "the clip survives the export");
      // Closing the vault saves every board; opening it again reads them as stored.
      await ask(
        bridge,
        command("app.vault.create", { name: "Other", location: join(root, "Documents") }),
      );
      await ask(bridge, command("app.vault.open", { path }));
      const again = (await core.openBoard(board)).blocks;
      assertEquals(again.find((one) => one.id === "f1")?.clip, true);
      assertEquals(again.find((one) => one.id === "f1")?.x, 100);
      assertEquals(again.find((one) => one.id === "n1")?.parent, "f1");
    });
  });
});
