/**
 * Starring a board and moving it between projects through the core's registered commands,
 * with its real workers, and the refusals for input the commands' schemas do not take.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import type { TreeChangeView } from "@notorious/protocol";
import { present, removeWithRetry } from "#test-kit";
import { refusalOf, send, snapshotOf, treeChangeOf } from "../testing.ts";

/**
 * A core with a fresh vault on a temporary folder, and a bridge to it, closed after `run`.
 */
async function withVault(run: (bridge: PageBridge) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-star-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await answer(bridge, "app.vault.create", { name: "Trips", location: join(root, "Documents") });
    await run(bridge);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Runs a registered command through the bridge and answers its value, failing on a refusal.
 */
async function answer(
  bridge: PageBridge,
  name: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const reply = await send(bridge, { type: "command.run", command: name, input });
  assert(reply.ok, refusalOf(reply));
  return reply.value;
}

/**
 * Runs a tree edit through the bridge and answers the tree change it made.
 */
async function ask(
  bridge: PageBridge,
  name: string,
  input: Record<string, unknown>,
): Promise<TreeChangeView> {
  return treeChangeOf(await answer(bridge, name, input));
}

Deno.test("star and move: a board is starred and moved between projects, never out of every project", async () => {
  await withVault(async (bridge) => {
    const japan = (await ask(bridge, "vault.project.create", { name: "Japan" })).created;
    const trip = present((await ask(bridge, "vault.project.create", { name: "Trip" })).created);
    const made = await ask(bridge, "vault.board.create", { name: "Budget", parent: trip });
    const board = present(made.created, "the new board");
    const starred = await ask(bridge, "vault.entry.star", { entry: board, starred: true });
    const find = (value: TreeChangeView) => value.entries.find((entry) => entry.id === board);
    assertEquals(find(starred)?.starred, true);
    const moved = await ask(bridge, "vault.entry.move", { entry: board, parent: japan });
    assertEquals(find(moved)?.parent, japan);
    assertEquals(find(moved)?.starred, true, "a move keeps the star");
    // A board never leaves every project (ADR-0186): moving it to the top is refused.
    const out = await send(bridge, {
      type: "command.run",
      command: "vault.entry.move",
      input: { entry: board, parent: null },
    });
    assert(!out.ok, "a board cannot move out of every project");
    const back = await ask(bridge, "vault.entry.move", { entry: board, parent: trip });
    assertEquals(find(back)?.parent, trip);
    const unstarred = await ask(bridge, "vault.entry.star", { entry: board, starred: false });
    assertEquals(find(unstarred)?.starred, undefined);
  });
});

Deno.test("star and move: hostile input is refused by name and changes nothing", async () => {
  await withVault(async (bridge) => {
    // A project with one board, then every malformed star and move.
    const project = present((await ask(bridge, "vault.project.create", { name: "Trip" })).created);
    const made = await ask(bridge, "vault.board.create", { name: "Budget", parent: project });
    const board = present(made.created, "the new board");
    const refusals: [string, Record<string, unknown>][] = [
      ["vault.entry.star", { entry: board, starred: "yes" }],
      ["vault.entry.star", { entry: board }],
      ["vault.entry.star", { entry: "__proto__", starred: true }],
      ["vault.entry.move", { entry: board, parent: "../../Windows" }],
      ["vault.entry.move", { entry: board, parent: board }],
      ["vault.entry.move", { entry: "99@99", parent: null }],
      ["vault.entry.move", { entry: board, parent: null, index: 0 }],
    ];
    for (const [name, input] of refusals) {
      const reply = await send(bridge, { type: "command.run", command: name, input });
      assert(!reply.ok, `${name} ${JSON.stringify(input)} was taken`);
    }
    const state = await send(bridge, { type: "app.state" });
    assert(state.ok);
    const entries = snapshotOf(state.value).entries;
    assertEquals(entries.map((entry) => [entry.name, entry.parent, entry.starred]), [
      ["Trip", null, undefined],
      ["Budget", project, undefined],
    ]);
  });
});
