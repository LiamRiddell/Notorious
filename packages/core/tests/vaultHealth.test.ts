/**
 * The core tells the page how the open vault is keeping (#241): whether its saves go through,
 * and the files skipped as damaged when it opened. The answer from the vault worker is read
 * defensively, since a worker is never trusted to send the shape it should.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS, removeWithRetry, renameWithRetry } from "#test-kit";
import { openVaultOf, snapshotOf, treeChangeOf } from "../testing.ts";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { HEALTH_POLL_MS, HEALTHY } from "../src/attachedVault.ts";
import { READ_ONLY_MESSAGES } from "../src/boardReadOnly.ts";
import { MAX_SHOWN_SKIPPED, readHealth } from "../src/vaultHealthRead.ts";

Deno.test("health: a well-formed answer reads as it is", () => {
  const health = {
    saveProblem: "There is not enough space on the disk. (os error 112)",
    diskFull: true,
    skipped: [{ path: "docs/01/changes/02/000003.chg", problem: "truncated" }],
    reach: "moved" as const,
    journalUnread: true,
  };
  assertEquals(readHealth(health), health);
  assertEquals(readHealth(HEALTHY), HEALTHY);
  // Named only while true, and never read from anything else.
  for (const journalUnread of [false, "yes", 1, {}]) {
    assertEquals(readHealth({ ...HEALTHY, journalUnread }), HEALTHY);
  }
});

Deno.test("health: a hostile answer reads as healthy, never as a crash", () => {
  for (const value of [null, undefined, 1, "full", [], { diskFull: "yes" }]) {
    assertEquals(readHealth(value), HEALTHY);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(readHealth(JSON.parse(`{"${word}": {"diskFull": true}}`)), HEALTHY);
  }
});

Deno.test("health: oversized and malformed skipped entries are cut down or dropped", () => {
  const many = Array.from({ length: 10_000 }, (_, index) => ({ path: `f${index}`, problem: "x" }));
  assertEquals(readHealth({ skipped: many }).skipped.length, MAX_SHOWN_SKIPPED);
  const read = readHealth({
    saveProblem: "x".repeat(10_000),
    skipped: [{ path: 1, problem: "x" }, { path: "a" }, null, "b", {
      path: "p".repeat(5_000),
      problem: "q".repeat(5_000),
    }],
  });
  assertEquals(read.saveProblem?.length, 500);
  assertEquals(read.skipped.length, 1);
  assertEquals([read.skipped[0]?.path.length, read.skipped[0]?.problem.length], [1_000, 100]);
});

Deno.test("health: the core polls every three seconds and starts healthy", () => {
  assertEquals(HEALTH_POLL_MS, 3_000);
  assert(Object.isFrozen(HEALTHY));
});

Deno.test("health: a damaged file is reported when the vault opens, and Try again answers", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-core-health-" });
  const appState = new MemoryAppState();
  const options = { appState, person: "Sam", defaultLocation: join(root, "Documents") };
  const core = await AppCore.start(options, () => newId());
  try {
    await assertRejects(() => core.runCommand("app.vault.save", {}));
    const made = await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const path = openVaultOf(made).path;
    assertEquals((await core.snapshot()).health, HEALTHY);
    // A stray chunk lands in the tree's changes, as a sync cut short might leave one.
    const changes = join(path, "tree", "changes", newId());
    await Deno.mkdir(changes, { recursive: true });
    await Deno.writeFile(join(changes, "000001.chg"), new Uint8Array([1, 2, 3]));
    // Another vault is shown, so the first is let go and its worker starts fresh when it opens.
    await core.runCommand("app.vault.create", { name: "Other", location: root });
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    await core.runCommand("app.vault.open", { path });
    // Wait for the report that names the skipped file: an earlier health change (the vault
    // closing as the other opens) can arrive first under load.
    const reported = await waitFor(() =>
      events.find((event) => event.type === "vault.health" && event.health.skipped.length > 0)
    );
    stop();
    assert(reported?.type === "vault.health");
    assertEquals(reported.health.saveProblem, null);
    assertEquals(reported.health.skipped.length, 1);
    assertEquals((await core.snapshot()).health.skipped.length, 1);
    await assertRejects(() => core.runCommand("app.vault.save", { extra: true }), Error, "extra");
    const retried = await core.runCommand("app.vault.save", {});
    assertEquals(snapshotOf(retried).health.saveProblem, null);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
});

/**
 * Waits up to five seconds for `found` to answer something.
 */
async function waitFor<Value>(found: () => Value | undefined): Promise<Value | undefined> {
  for (let tries = 0; tries < 100; tries += 1) {
    const value = found();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return undefined;
}

Deno.test("reach: a vault moved while open is reported, its boards read-only until Locate, which keeps every edit", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-core-reach-" }));
  const appState = new MemoryAppState();
  const options = { appState, person: "Sam", defaultLocation: join(root, "Documents") };
  const core = await AppCore.start(options, () => newId());
  const moved = join(root, "Moved vault");
  try {
    const made = await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const { path, id } = openVaultOf(made);
    const created = await runBoardCommand(core, { name: "Budget" });
    const board = present(treeChangeOf(created).board, "the new board");
    await core.openBoard(board);
    const add = {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "kept" } },
    };
    assertEquals((await core.run(board, [add], null)).ok, true);
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    await renameWithRetry(path, moved);
    const reported = await waitFor(() =>
      events.find((event) => event.type === "vault.health" && event.health.reach === "moved")
    );
    stop();
    assert(reported !== undefined, "the core noticed the vault had gone");
    // While the vault can't be reached its boards are read-only (ADR-0109): an edit is refused by
    // name rather than kept where it can't be saved.
    const later = {
      command: "board.block.add",
      input: { block: { id: "n2", kind: "note", x: 0, y: 200, w: 320, h: 120, text: "later" } },
    };
    assertEquals(await core.run(board, [later], null), {
      ok: false,
      code: "not_allowed",
      message: READ_ONLY_MESSAGES.vault_moved,
    });
    // Locate: the same vault at its new place opens, with every edit made before it went.
    const located = await core.runCommand("app.vault.open", { path: moved, expect: id });
    assertEquals(openVaultOf(located).path, moved);
    assertEquals((await core.openBoard(board)).blocks.map((block) => block.id), ["n1"]);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
});

Deno.test("reach: a vault folder the app can't read is refused by name when opened", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-core-denied-" }));
  const appState = new MemoryAppState();
  const options = { appState, person: "Sam", defaultLocation: join(root, "Documents") };
  const core = await AppCore.start(options, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "Locked", location: root });
    const { path } = openVaultOf(made);
    // Another vault is open while the first is locked, as when it is chosen in the launcher.
    await core.runCommand("app.vault.create", { name: "Other", location: root });
    if (Deno.build.os !== "windows") return;
    const icacls = (args: string[]) =>
      new Deno.Command("icacls", { args: [path, ...args], stdout: "null" }).output();
    await icacls(["/deny", "*S-1-1-0:(OI)(CI)(RD)"]);
    try {
      const refused = await core.runCommand("app.vault.open", { path }).then(
        () => null,
        (error) => error,
      );
      assertEquals(refused?.problem, "cant_read");
      assertEquals(refused?.message, "Windows isn't letting Notorious read this folder");
    } finally {
      await icacls(["/remove:d", "*S-1-1-0"]);
    }
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
});
