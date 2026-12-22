/**
 * The board on screen, remembered per vault (app-flows.md, "Restoring the last session"): the
 * page tells the core with `app.board.shown`, the app snapshot names it on the vault, a restart
 * reads it back, Home forgets it, and a board deleted since, or one the vault never held, is
 * never named.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assertEquals, assertRejects } from "@std/assert";
import { ownField } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { shownBoardSetting } from "../src/appCoreTypes.ts";

/**
 * A core on `appState` with the vault in `root` open, closed after `run`.
 */
async function withCore(
  appState: MemoryAppState,
  root: string,
  run: (core: AppCore) => Promise<void>,
): Promise<void> {
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: root },
    () => newId(),
  );
  try {
    await run(core);
  } finally {
    await core.close();
  }
}

/**
 * A new board's document id.
 */
async function newBoard(core: AppCore, name: string): Promise<string> {
  await runBoardCommand(core, { name });
  const entry = (await core.snapshot()).entries.find((item) => item.name === name);
  return entry?.documentId ?? "";
}

Deno.test("shown board: remembered, read back after a restart, and forgotten for Home", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-shown-" }));
  const appState = new MemoryAppState();
  try {
    let budget = "";
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      budget = await newBoard(core, "Budget");
      assertEquals((await core.snapshot()).vault?.board, null);
      const answer = await core.runCommand("app.board.shown", { board: budget });
      assertEquals(ownField(ownField(answer, "vault"), "board"), budget);
    });
    // The next start reopens the vault, and its snapshot names the board.
    await withCore(appState, root, async (core) => {
      await core.reopenLast();
      assertEquals((await core.snapshot()).vault?.board, budget);
      await core.runCommand("app.board.shown", { board: null });
      assertEquals((await core.snapshot()).vault?.board, null);
    });
    await withCore(appState, root, async (core) => {
      await core.reopenLast();
      assertEquals((await core.snapshot()).vault?.board, null);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("shown board: a board the vault does not hold, or deleted since, is never named", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-shown-" }));
  const appState = new MemoryAppState();
  try {
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const plan = await newBoard(core, "Plan");
      // A well formed id the vault does not hold changes nothing.
      await core.runCommand("app.board.shown", { board: plan });
      await core.runCommand("app.board.shown", { board: "01JB8Q00000000000000000NNE" });
      assertEquals((await core.snapshot()).vault?.board, plan);
      // Deleted since: the snapshot names nothing, though the setting still holds it.
      const entry = (await core.snapshot()).entries.find((item) => item.documentId === plan);
      await core.runCommand("vault.entry.remove", { entry: entry?.id ?? "" });
      assertEquals((await core.snapshot()).vault?.board, null);
      const vault = (await core.snapshot()).vault?.id ?? "";
      assertEquals(await appState.getSetting(shownBoardSetting(vault)), plan);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("shown board: anything but a board id or null is refused, prototype names included", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-shown-" }));
  const appState = new MemoryAppState();
  try {
    await withCore(appState, root, async (core) => {
      await core.runCommand("app.vault.create", { name: "Trip", location: root });
      const refused: unknown[] = ["", "board", "x".repeat(27), 3, {}, [
        "01JB8Q00000000000000000NNE",
      ]];
      refused.push("01jb8q00000000000000000nne", "<script>", ...PROTOTYPE_WORDS);
      for (const board of refused) {
        await expectPrototypeUntouched(() =>
          assertRejects(() => core.runCommand("app.board.shown", { board }))
        );
      }
      await assertRejects(() => core.runCommand("app.board.shown", {}));
      assertEquals((await core.snapshot()).vault?.board, null);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("shown board: with no vault open nothing is remembered", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-shown-" }));
  try {
    await withCore(new MemoryAppState(), root, async (core) => {
      const answer = await core.runCommand("app.board.shown", { board: null });
      assertEquals(ownField(answer, "vault"), null);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
