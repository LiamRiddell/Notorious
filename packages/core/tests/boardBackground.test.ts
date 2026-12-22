/**
 * The board's background end to end (#222, ADR-0254): set through the bridge, it reaches the page
 * in a patch, is in the board's snapshot when the board opens again, survives closing and opening
 * the vault (it is saved in the board's file), and a clear takes it away again. A hostile name is
 * refused and the board keeps the one it had.
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { present } from "#test-kit";
import { ask, askBoard, command, follow, nextEvent, patchOf, treeChangeOf } from "../testing.ts";

/**
 * A core on `appState` and the folder `root`, and a bridge to it, closed after `run`.
 */
async function withCore(
  appState: MemoryAppState,
  root: string,
  run: (core: AppCore, bridge: PageBridge) => Promise<void>,
): Promise<void> {
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: join(root, "Documents") },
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

Deno.test("background: set, sent as a patch, in the snapshot, saved, refused when hostile, cleared", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-background-" });
  const appState = new MemoryAppState();
  let board = "";
  await withCore(appState, root, async (core, bridge) => {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const tree = await askBoard(bridge, { name: "Plan" });
    board = present(treeChangeOf(tree).board, "the new board");
    assertEquals((await core.openBoard(board)).background, null);
    await follow(bridge, `board/${board}`);
    // Set through the bridge: the page hears it in a patch.
    const { cursor } = await bridge.next(-1);
    const set = { command: "board.background.set", input: { name: "dark_gray" } };
    assertEquals(
      (await ask(bridge, { type: "board.run", board, commands: [set], note: null }))["ok"],
      true,
    );
    assertEquals(patchOf(await nextEvent(bridge, cursor, "board.patch")).background, "dark_gray");
    assertEquals((await core.openBoard(board)).background, "dark_gray");
    // A patch that does not change it leaves it out.
    const { cursor: next } = await bridge.next(-1);
    const add = {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 } },
    };
    await ask(bridge, { type: "board.run", board, commands: [add], note: null });
    assertEquals(patchOf(await nextEvent(bridge, next, "board.patch")).background, undefined);
    // A name that is no background is refused and the board keeps the one it had.
    const hostile = { command: "board.background.set", input: { name: "__proto__" } };
    assertEquals(
      (await ask(bridge, { type: "board.run", board, commands: [hostile], note: null }))["ok"],
      false,
    );
    assertEquals((await core.openBoard(board)).background, "dark_gray");
  });
  // Saved in the board's file: the next start reads it back.
  await withCore(appState, root, async (core, bridge) => {
    await core.reopenLast();
    assertEquals((await core.openBoard(board)).background, "dark_gray");
    // Clearing it takes it away for everyone.
    await follow(bridge, `board/${board}`);
    const { cursor: cleared } = await bridge.next(-1);
    const clear = { command: "board.background.set", input: { name: null } };
    await ask(bridge, { type: "board.run", board, commands: [clear], note: null });
    assertEquals(patchOf(await nextEvent(bridge, cleared, "board.patch")).background, null);
    assertEquals((await core.openBoard(board)).background, null);
  });
  await Deno.remove(root, { recursive: true });
});
