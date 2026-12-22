/**
 * @module
 * The shipped core with the pen's Pressure row, image Match size and the Align menu's Match size
 * held (ADR-0421, docs/mvp.md section 8, #1787), end to end with its real workers:
 * `app.pen.pressure.set`, `board.image.match_size` and `board.block.match_size` are absent from the
 * registry (and present in a development run), and a board with a pen stroke that holds pressure
 * for each point opens as stored, moves, exports and opens again with every pressure kept, while a
 * held Match size is refused, told as held back, and changes nothing. A development run's Match size
 * really changes a size, so the refusal is the hold and not a bad input. What the pressure draws
 * (the line's width) is not checked here: the export carries the points' x and y only.
 */
import "#every-plugin-model";
import { IMAGES_CORE } from "#images-core";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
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

const HELD = ["app.pen.pressure.set", "board.image.match_size", "board.block.match_size"] as const;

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
      ...IMAGES_CORE,
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginDefaults: "public",
      plugins: "arranging,drawings,images",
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
  const root = await Deno.makeTempDir({ prefix: "notorious-held-pen-" });
  try {
    await body(root);
  } finally {
    await Deno.remove(root, { recursive: true });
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
 * A pen stroke of four points, each with its own pressure: x, y and pressure for each.
 */
const STROKE = [0, 0, 0.2, 40, 10, 0.4, 80, 30, 0.8, 120, 60, 1];

Deno.test("held: the registry lacks Pressure and Match size and keeps the commands beside them", async () => {
  await withRoot(async (root) => {
    await withCoreOn(root, false, (core) => {
      for (const name of HELD) assertEquals(core.commands.get(name), undefined, name);
      for (const name of ["board.block.move", "board.block.align", "board.block.tidy"]) {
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

Deno.test("held: a stroke with pressure opens, edits, exports and opens again with every pressure kept", async () => {
  await withRoot(async (root) => {
    await withCoreOn(root, false, async (core, bridge) => {
      const created = await ask(
        bridge,
        command("app.vault.create", { name: "Plan", location: join(root, "Documents") }),
      );
      const tree = await askBoard(bridge, { name: "Flow" });
      const board = present(treeChangeOf(tree).board, "the new board");
      await follow(bridge, `board/${board}`);
      // The stroke and a sticky, then moves beside the stroke's stored points.
      const stroke = { id: "d1", kind: "stroke", x: 0, y: 0, w: 120, h: 60, points: STROKE };
      const sticky = { id: "n1", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "Beside" };
      const small = { id: "n2", kind: "sticky", x: 300, y: 300, w: 120, h: 120, text: "Small" };
      await runOn(bridge, board, [
        { command: "board.block.add", input: { block: stroke } },
        { command: "board.block.add", input: { block: sticky } },
        { command: "board.block.add", input: { block: small } },
      ]);
      const pressures = (blocks: readonly { id: string; points?: readonly number[] }[]) =>
        (blocks.find((one) => one.id === "d1")?.points ?? []).filter((_, at) => at % 3 === 2);
      const opened = (await core.openBoard(board)).blocks;
      assertEquals(pressures(opened), [0.2, 0.4, 0.8, 1], "the stroke holds its pressures");
      await runOn(bridge, board, [
        { command: "board.block.move", input: { id: "d1", x: 50, y: 50 } },
        { command: "board.block.move", input: { id: "n1", x: 320, y: 20 } },
      ]);
      assertEquals(pressures((await core.openBoard(board)).blocks), [0.2, 0.4, 0.8, 1]);
      // A held Match size is refused as held back, with a valid input, and changes nothing. The
      // image command is given two stickies: open it would say bad_block, never feature.unreleased.
      for (const name of ["board.block.match_size", "board.image.match_size"]) {
        const input = { ids: ["n2", "n1"], dimension: "width" };
        const refused = await send(bridge, {
          type: "board.run",
          board,
          commands: [{ command: name, input }],
          note: null,
        });
        const answer = refused.ok ? recordOf(refused.value) : {};
        assertFalse(answer["ok"] === true, `${name} does not run`);
        assertStringIncludes(JSON.stringify(answer), "feature.unreleased", name);
      }
      const same = (await core.openBoard(board)).blocks.find((one) => one.id === "n1");
      assertEquals([same?.w, same?.h], [200, 200], "the held Match size changed nothing");
      const out = join(root, "Exports");
      await Deno.mkdir(out);
      const canvas = await ask(
        bridge,
        command("app.board.export", { board, format: "canvas", folder: out }),
      );
      assertEquals(canvas["written"], ["Flow.canvas"]);
      // Closing the vault saves every board; opening it again reads them as stored.
      await ask(
        bridge,
        command("app.vault.create", { name: "Other", location: join(root, "Documents") }),
      );
      await ask(bridge, command("app.vault.open", { path: openVaultOf(created).path }));
      assertEquals(pressures((await core.openBoard(board)).blocks), [0.2, 0.4, 0.8, 1]);
    });
  });
});

Deno.test("open: the same Match size really resizes, so the held refusal above is the hold", async () => {
  await withRoot(async (root) => {
    await withCoreOn(root, true, async (core, bridge) => {
      await ask(
        bridge,
        command("app.vault.create", { name: "Plan", location: join(root, "Documents") }),
      );
      const tree = await askBoard(bridge, { name: "Flow" });
      const board = present(treeChangeOf(tree).board, "the new board");
      await follow(bridge, `board/${board}`);
      const big = { id: "n1", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "Big" };
      const small = { id: "n2", kind: "sticky", x: 300, y: 300, w: 120, h: 120, text: "Small" };
      await runOn(bridge, board, [
        { command: "board.block.add", input: { block: big } },
        { command: "board.block.add", input: { block: small } },
      ]);
      // A second run: a command that names a block checks it against the board as it stands then.
      await runOn(bridge, board, [{
        command: "board.block.match_size",
        input: { ids: ["n2", "n1"], dimension: "width" },
      }]);
      const matched = (await core.openBoard(board)).blocks.find((one) => one.id === "n1");
      assertEquals(matched?.w, 120, "n1 took n2's width, from 200 to 120");
    });
  });
});
