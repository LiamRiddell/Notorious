/**
 * @module
 * A vault moved to another computer, through the whole core (ADR-0666): a core whose app data knows
 * nothing of the vault opens the folder, edits a board and adds one, and the first core reads both
 * after it opens the folder again. With the vault open on both at once, neither loses the other's work.
 */
import { STICKY_CORE } from "#sticky-core";
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, askBoard, boardOf, command } from "../testing.ts";
import { removeWithRetry } from "#test-kit";

/**
 * A computer: a core with its own app data, and the page's way to it.
 */
interface Computer {
  readonly state: MemoryAppState;
  readonly bridge: PageBridge;
  readonly close: () => Promise<void>;
}

/**
 * Starts a computer over `state`, its default vault location under `root`.
 */
async function computer(root: string, state = new MemoryAppState()): Promise<Computer> {
  const core = await AppCore.start(
    { ...STICKY_CORE, appState: state, person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  return {
    state,
    bridge,
    close: async () => {
      bridge.close();
      await core.close();
    },
  };
}

/**
 * Adds a sticky called `id` to `board` and answers the reply.
 */
async function addSticky(bridge: PageBridge, board: string, id: string) {
  const block = { id, kind: "sticky", x: 0, y: 0, w: 100, h: 100 };
  return await ask(bridge, {
    type: "board.run",
    board,
    commands: [{ command: "board.block.add", input: { block } }],
    note: null,
  });
}

/**
 * The ids of the blocks on `board`, sorted.
 */
async function blocksOn(bridge: PageBridge, board: string): Promise<string[]> {
  const snapshot = boardOf(await ask(bridge, { type: "board.open", board }));
  return snapshot.blocks.map((block) => block.id).sort();
}

Deno.test("another computer: a vault with no app data of its own there opens, is edited and goes back", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-another-computer-" });
  const vault = join(root, "Docs", "V");
  try {
    const first = await computer(root);
    await ask(
      first.bridge,
      command("app.vault.create", { name: "V", location: join(root, "Docs") }),
    );
    const board = String((await askBoard(first.bridge, { name: "Wall" }))["board"]);
    assertEquals((await addSticky(first.bridge, board, "one"))["ok"], true);
    await first.close();

    const second = await computer(root);
    await ask(second.bridge, command("app.vault.open", { path: vault }));
    assertEquals(await blocksOn(second.bridge, board), ["one"]);
    const reply = await addSticky(second.bridge, board, "two");
    assertEquals(reply["ok"], true, JSON.stringify(reply));
    const added = String((await askBoard(second.bridge, { name: "Added there" }))["board"]);
    assertEquals((await addSticky(second.bridge, added, "three"))["ok"], true);
    await second.close();

    // The same computer again, from its own app data, keeps its place in the vault.
    const secondAgain = await computer(root, second.state);
    await ask(secondAgain.bridge, command("app.vault.open", { path: vault }));
    assertEquals((await addSticky(secondAgain.bridge, board, "four"))["ok"], true);
    await secondAgain.close();

    const back = await computer(root, first.state);
    await ask(back.bridge, command("app.vault.open", { path: vault }));
    assertEquals(await blocksOn(back.bridge, board), ["four", "one", "two"]);
    assertEquals(await blocksOn(back.bridge, added), ["three"]);
    assertEquals((await addSticky(back.bridge, board, "five"))["ok"], true);
    await back.close();
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("another computer: with the vault open on both at once, neither loses the other's work", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-both-computers-" });
  const vault = join(root, "Docs", "V");
  try {
    const maker = await computer(root);
    const path = join(root, "Docs");
    await ask(maker.bridge, command("app.vault.create", { name: "V", location: path }));
    const board = String((await askBoard(maker.bridge, { name: "Wall" }))["board"]);
    assertEquals((await addSticky(maker.bridge, board, "one"))["ok"], true);
    await maker.close();

    // Both have the vault open and the board on screen, and each edits it, as over a shared drive.
    const first = await computer(root, maker.state);
    const second = await computer(root);
    for (const each of [first, second]) {
      await ask(each.bridge, command("app.vault.open", { path: vault }));
      assertEquals(await blocksOn(each.bridge, board), ["one"]);
    }
    const said = await Promise.all([
      addSticky(first.bridge, board, "two"),
      addSticky(second.bridge, board, "three"),
    ]);
    assertEquals(said.map((reply) => reply["ok"]), [true, true]);
    await Promise.all([first.close(), second.close()]);

    // What each added is in the folder, so whoever opens it next has both.
    for (const state of [first.state, second.state, new MemoryAppState()]) {
      const next = await computer(root, state);
      await ask(next.bridge, command("app.vault.open", { path: vault }));
      assertEquals(await blocksOn(next.bridge, board), ["one", "three", "two"]);
      await next.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});
