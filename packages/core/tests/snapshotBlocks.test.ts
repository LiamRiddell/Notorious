/**
 * The blocks of a board's snapshot, kept between snapshots while nothing changed (#1443): a board
 * the person switches back to sends the blocks it sent before, and every change, the person's
 * through the page or one through the core, a move, an add and a remove, is in the next
 * snapshot. A caller that changes the list it was given does not change the next one.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { eventually, present, removeWithRetry } from "#test-kit";
import { ask, askBoard, command, follow, nextEvent, treeChangeOf } from "../testing.ts";

/**
 * A core with a vault and one board in a temporary folder, its bridge following the board,
 * removed after `run`.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-snapshot-blocks-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const board = present(treeChangeOf(await askBoard(bridge, { name: "Plan" })).board, "board");
    await follow(bridge, `board/${board}`);
    await run(core, bridge, board);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Runs `commands` on `board` as the page does and waits for the patch they made.
 */
async function runAsPage(
  bridge: PageBridge,
  board: string,
  commands: readonly { command: string; input: unknown }[],
): Promise<void> {
  const { cursor } = await bridge.next(-1);
  const answer = await ask(bridge, { type: "board.run", board, commands, note: null });
  assertEquals(answer["ok"], true);
  await nextEvent(bridge, cursor, "board.patch");
}

/**
 * The adds of notes `ids`, each 320 by 120 at its own place.
 */
function adds(ids: readonly string[]) {
  return ids.map((id, index) => ({
    command: "board.block.add",
    input: { block: { id, kind: "note", x: index * 400, y: 0, w: 320, h: 120 } },
  }));
}

/**
 * The ids and places of a snapshot's blocks, in id order.
 */
function places(blocks: readonly { id: string; x: number; y: number }[]) {
  return blocks.map(({ id, x, y }) => ({ id, x, y })).sort((left, right) =>
    left.id < right.id ? -1 : 1
  );
}

Deno.test("snapshot blocks: a board nothing changed on sends the same blocks again", async () => {
  await withBoard(async (core, bridge, board) => {
    await runAsPage(bridge, board, adds(["n1", "n2", "n3"]));
    const first = await core.openBoard(board);
    const second = await core.openBoard(board);
    assertEquals(second.blocks, first.blocks);
    assertEquals(places(second.blocks).map((block) => block.id), ["n1", "n2", "n3"]);
  });
});

Deno.test("snapshot blocks: every change is in the next snapshot", async () => {
  await withBoard(async (core, bridge, board) => {
    await runAsPage(bridge, board, adds(["n1", "n2"]));
    assertEquals((await core.openBoard(board)).blocks.length, 2);
    // A move by the person through the page.
    await runAsPage(bridge, board, [{
      command: "board.block.move",
      input: { id: "n1", x: 900, y: 700 },
    }]);
    const moved = places((await core.openBoard(board)).blocks);
    assertEquals(moved[0], { id: "n1", x: 900, y: 700 });
    // An add through the core, as an agent's or an import's write reaches the board.
    const added = await core.run(board, adds(["n9"]), null);
    assert(added.ok);
    await eventually(
      async () => (await core.openBoard(board)).blocks.length === 3,
      "the core's add in the snapshot",
    );
    // A remove.
    await runAsPage(bridge, board, [{ command: "board.block.remove", input: { id: "n2" } }]);
    const left = places((await core.openBoard(board)).blocks).map((block) => block.id);
    assertEquals(left, ["n1", "n9"]);
  });
});

Deno.test("snapshot blocks: changing the list a snapshot gave does not change the next", async () => {
  await withBoard(async (core, bridge, board) => {
    await runAsPage(bridge, board, adds(["n1"]));
    const given = await core.openBoard(board);
    const extra = present((await core.openBoard(board)).blocks[0], "n1");
    // Its type keeps the list read-only; a caller in plain JavaScript could still change it.
    Reflect.set(given.blocks, "length", 0);
    Reflect.apply(Array.prototype.push, given.blocks, [extra, extra]);
    assertEquals((await core.openBoard(board)).blocks.length, 1);
  });
});

Deno.test("snapshot blocks: forty writes with a snapshot read after each all reach it", async () => {
  await withBoard(async (core, _bridge, board) => {
    const ids = Array.from({ length: 40 }, (_value, i) => `n${i}`);
    // A snapshot is read after each write, so the kept list is read again after every one.
    for (const call of adds(ids)) {
      const done = await core.run(board, [call], null);
      assert(done.ok);
      await core.openBoard(board);
    }
    await eventually(
      async () => (await core.openBoard(board)).blocks.length === ids.length,
      "every add in the snapshot",
    );
    const read = places((await core.openBoard(board)).blocks).map((block) => block.id);
    assertEquals(read, [...ids].sort());
  });
});
