/**
 * @module
 * A board needs a parent project (ADR-0186, #619). `vault.board.create` with no parent, or one
 * that is not a project of the open vault, is refused by name and makes no board, through the
 * command, the page's bridge and an agent's tool; a vault that held boards at the top has them
 * filed in a project called Unfiled when the core opens it.
 */
import { vaultForCore } from "#vault-devices";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId, openTree } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { send } from "../testing.ts";

/**
 * The app state of the core the test runs, so a vault made by hand is made as its device.
 */
let appState = new MemoryAppState();

/**
 * A core with one vault open, in a temporary folder that is removed afterwards.
 */
async function withCore(run: (core: AppCore, root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-needs-" }));
  appState = new MemoryAppState();
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "Research", location: root });
    await run(core, root);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The text field `key` of an answer, failing the test when it has none.
 */
function textOf(value: unknown, key: string): string {
  const field = typeof value === "object" && value !== null ? Reflect.get(value, key) : null;
  if (typeof field !== "string") throw new Error(`no ${key} in ${JSON.stringify(value)}`);
  return field;
}

/**
 * How many boards the open vault's tree holds.
 */
async function boardCount(core: AppCore): Promise<number> {
  return (await core.snapshot()).entries.filter((entry) => entry.kind === "board").length;
}

Deno.test("board needs a project: no parent is refused, naming the parent, and makes no board", async () => {
  await withCore(async (core) => {
    const error = await assertRejects(() =>
      core.runCommand("vault.board.create", { name: "Loose" })
    );
    assert(String(error).includes("parent"), String(error));
    assertEquals(await boardCount(core), 0);
    assertEquals((await core.snapshot()).entries, []);
  });
});

Deno.test("board needs a project: a project makes the board, with no warning field", async () => {
  await withCore(async (core) => {
    const project = textOf(
      await core.runCommand("vault.project.create", { name: "Trip" }),
      "created",
    );
    const answer = await core.runCommand("vault.board.create", { name: "Plan", parent: project });
    assert(textOf(answer, "board").length > 0);
    assertEquals(Reflect.has(answer, "warnings"), false);
    assertEquals(await boardCount(core), 1);
  });
});

Deno.test("board needs a project: hostile parents are refused and make no board", async () => {
  await withCore(async (core) => {
    // A real board in a real project, so the refusals below can be told from an empty vault.
    const board = textOf(
      await core.runCommand("vault.board.create", {
        name: "Real",
        parent: textOf(await core.runCommand("vault.project.create", { name: "Trip" }), "created"),
      }),
      "created",
    );
    // Every shape of parent that is not a project of this vault, including look-alikes.
    const parents: unknown[] = [
      null,
      "",
      " ",
      "​",
      "‮1@1",
      "１@１",
      "<script>alert(1)</script>",
      "../x",
      "99@99",
      board,
      7,
      {},
      [],
      ...PROTOTYPE_WORDS,
    ];
    // Each is refused, and the prototype is the same afterwards.
    await expectPrototypeUntouched(async () => {
      for (const parent of parents) {
        await assertRejects(
          () => core.runCommand("vault.board.create", { name: "Loose", parent }),
          Error,
          undefined,
          `parent ${JSON.stringify(parent)}`,
        );
      }
    });
    assertEquals(await boardCount(core), 1, "only the real board exists");
  });
});

Deno.test("board needs a project: a removed project and another vault's project are refused", async () => {
  await withCore(async (core, root) => {
    const gone = textOf(await core.runCommand("vault.project.create", { name: "Gone" }), "created");
    await core.runCommand("vault.entry.remove", { entry: gone });
    await assertRejects(() => core.runCommand("vault.board.create", { name: "x", parent: gone }));
    const elsewhere = textOf(
      await core.runCommand("vault.project.create", { name: "Elsewhere" }),
      "created",
    );
    await core.runCommand("app.vault.create", { name: "Other", location: root });
    await assertRejects(() =>
      core.runCommand("vault.board.create", { name: "x", parent: elsewhere })
    );
    assertEquals(await boardCount(core), 0);
  });
});

Deno.test("board needs a project: the page's bridge and an agent's command refuse it too", async () => {
  await withCore(async (core) => {
    const bridge = new PageBridge(core);
    const reply = await send(bridge, {
      type: "command.run",
      command: "vault.board.create",
      input: { name: "Loose" },
    });
    assert(!reply.ok, "the bridge made a board with no parent");
    await assertRejects(() => core.runAgentCommand("vault.board.create", { name: "Loose" }, null));
    assertEquals(await boardCount(core), 0);
  });
});

Deno.test("board needs a project: a board moved out of every project is refused", async () => {
  await withCore(async (core) => {
    const project = textOf(
      await core.runCommand("vault.project.create", { name: "Trip" }),
      "created",
    );
    const made = await core.runCommand("vault.board.create", { name: "Plan", parent: project });
    const board = textOf(made, "created");
    await assertRejects(() => core.runCommand("vault.entry.move", { entry: board }), Error);
    await assertRejects(
      () => core.runCommand("vault.entry.move", { entry: board, parent: null }),
      Error,
      "parent project",
    );
    const parent = (await core.snapshot()).entries.find((entry) => entry.id === board)?.parent;
    assertEquals(parent, project);
  });
});

Deno.test("board needs a project: a vault with boards at the top files them under Unfiled when opened", async () => {
  await withCore(async (core, root) => {
    const folder = join(root, "Old");
    const { storage } = await vaultForCore(appState, folder);
    const replica = String(await appState.getSetting("device.replica"));
    const { store, tree } = await openTree(storage, replica);
    for (const name of ["One", "Two"]) tree.createBoard(name, newId(), null);
    tree.commit();
    await store.save();
    await core.runCommand("app.vault.open", { path: folder });
    const entries = (await core.snapshot()).entries;
    const unfiled = entries.find((entry) => entry.name === "Unfiled");
    assert(unfiled !== undefined && unfiled.parent === null);
    assertEquals(
      entries.filter((entry) => entry.parent === unfiled.id).map((entry) => entry.name),
      ["One", "Two"],
    );
    assertEquals(entries.filter((entry) => entry.kind === "board" && entry.parent === null), []);
  });
});
