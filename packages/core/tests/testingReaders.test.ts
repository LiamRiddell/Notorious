/**
 * The test helpers that read a command's answer through the Core API's own models: each reads
 * the answer it names and fails on any other, so a test never trusts a shape it did not check.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assertEquals, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { InputError } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { present } from "#test-kit";
import { boardOf, openVaultOf, snapshotOf, treeChangeOf } from "../testing.ts";

Deno.test("test readers: each reads its own answer and refuses the others", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-readers-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  try {
    // Before a vault opens, the snapshot reads and the open vault does not.
    const empty = await core.snapshot();
    assertEquals(snapshotOf(empty).vault, null);
    assertThrows(() => openVaultOf(empty), Error, "no vault is open");
    const made = await core.runCommand("app.vault.create", { name: "Readers", location: root });
    assertEquals(openVaultOf(made).name, "Readers");
    assertThrows(() => treeChangeOf(made), InputError);
    // A tree edit reads as a tree change and never as the app.
    const created = await runBoardCommand(core, { name: "Budget" });
    assertEquals(treeChangeOf(created).entries.map((entry) => entry.name), ["Tests", "Budget"]);
    assertThrows(() => snapshotOf(created), InputError);
    // A board read once reads as its snapshot, and a tree change does not.
    const board = present(treeChangeOf(created).board, "the new board");
    assertEquals(boardOf(await core.openBoard(board)).board, board);
    assertThrows(() => boardOf(created), InputError);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("test readers: hostile: odd values are refused, never read as an answer", () => {
  const odd = [undefined, null, 0, "", [], {}, Object.create({ vault: null }), { __proto__: null }];
  for (const value of odd) {
    assertThrows(() => snapshotOf(value), InputError);
    assertThrows(() => treeChangeOf(value), InputError);
    assertThrows(() => boardOf(value), InputError);
  }
});
