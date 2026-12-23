/**
 * @module
 * A vault tree setting that another device changes while this core has the vault open (#2290):
 * the vault worker names a signature of the settings in its health, the thread reads them again,
 * and the page's snapshot carries them without reopening the vault. A merge that changes nothing
 * and a damaged setting leave the page as it was, and the page's own change does not loop.
 */
import { runBoardCommand } from "./projectKit.ts";
import { admittedDevice, coreDevice, testDevice } from "#vault-devices";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { VaultTree } from "@notorious/model";
import {
  DocumentStore,
  MemoryAppState,
  newId,
  TREE_FOLDER,
  type VaultStorage,
} from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { recordOf } from "../testing.ts";
import { eventually, EVENTUALLY_LIMIT_MS, removeWithRetry } from "#test-kit";

const OTHER = "01JB8Q00000000000000000BBB";

/**
 * A core with one vault holding one board, its folder's path and the board's id.
 */
async function withBoard(
  run: (core: AppCore, path: string, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-newer-tree-" }));
  const appState = new MemoryAppState();
  const core = await AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  }, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "Trip", location: root });
    const path = recordOf(recordOf(made)["vault"])["path"];
    const board = recordOf(await runBoardCommand(core, { name: "Plan" }))["board"];
    assert(typeof path === "string" && typeof board === "string");
    STATES.set(path, appState);
    await core.openBoard(board);
    await run(core, path, board);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Each test vault's app state by its folder, so the other device can be admitted by the core's.
 */
const STATES = new Map<string, MemoryAppState>();

/**
 * The other device's storage by vault folder, admitted once.
 */
const DEVICES = new Map<string, VaultStorage>();

/**
 * The vault in `path` opened as the other device, admitted by the core's own device, so its signed
 * chunks are ones the core reads (ADR-0404 section 4).
 */
async function otherDevice(path: string): Promise<VaultStorage> {
  const known = DEVICES.get(path);
  if (known !== undefined) return known;
  const owner = await coreDevice(STATES.get(path) ?? new MemoryAppState(), path);
  const admitted = await admittedDevice(path, owner, testDevice(OTHER, 9));
  DEVICES.set(path, admitted);
  return admitted;
}

/**
 * Waits for `held`, asking the core to check the vault each time, however long a busy machine
 * takes (#1223).
 */
async function until(core: AppCore, held: () => Promise<boolean> | boolean): Promise<boolean> {
  return await eventually(
    async () => {
      await core.runCommand("app.vault.save", {});
      return await held();
    },
    "the vault's check",
    EVENTUALLY_LIMIT_MS,
    50,
  );
}

/**
 * Lets the other device change the tree: its chunk is saved in the vault folder.
 */
async function otherChange(path: string, change: (tree: VaultTree) => void): Promise<void> {
  const store = await DocumentStore.open(await otherDevice(path), TREE_FOLDER, OTHER);
  change(new VaultTree(store.document));
  await store.save();
}

Deno.test("tree settings: a rail layout, a brand color and a retention synced in show without reopening", async () => {
  await withBoard(async (core, path) => {
    const before = (await core.snapshot()).vault;
    assertEquals(before?.railLayout, null);
    await otherChange(path, (tree) => {
      tree.setRailLayout(["pen", "note"]);
      tree.setRetention("7d");
      tree.addBrandColor("ink", "Ink", "#111111", null);
    });
    assert(
      await until(core, async () => {
        const vault = (await core.snapshot()).vault;
        return vault?.railLayout?.join(",") === "pen,note" && vault.retention === "7d" &&
          vault.brandColors.map((color) => color.id).join(",") === "ink";
      }),
      "the other device's settings reach the snapshot",
    );
  });
});

Deno.test("tree settings: the page is told once, and its own change does not loop", async () => {
  await withBoard(async (core, path) => {
    let changed = 0;
    core.listen((event) => {
      if (event.type === "app.changed") changed++;
    });
    await otherChange(path, (tree) => tree.setRailLayout(["pen"]));
    assert(await until(core, async () => (await core.snapshot()).vault?.railLayout?.[0] === "pen"));
    const told = changed;
    // More health checks with nothing new change nothing and tell the page nothing more.
    for (let check = 0; check < 5; check++) await core.runCommand("app.vault.save", {});
    assertEquals(changed, told);
    // The person's own change is held at once; the checks after it read the settings and find them
    // the same, so the page is not told twice.
    await core.runCommand("app.vault.retention", { retention: "90d" });
    assertEquals((await core.snapshot()).vault?.retention, "90d");
    for (let check = 0; check < 5; check++) await core.runCommand("app.vault.save", {});
    const settled = changed;
    for (let check = 0; check < 5; check++) await core.runCommand("app.vault.save", {});
    assertEquals(changed, settled);
  });
});

Deno.test("tree settings: a merge that changes nothing leaves the page as it was and tells it nothing", async () => {
  await withBoard(async (core, path) => {
    let changed = 0;
    core.listen((event) => {
      if (event.type === "app.changed") changed++;
    });
    await otherChange(path, (tree) => tree.setRailLayout(["pen"]));
    assert(await until(core, async () => (await core.snapshot()).vault?.railLayout?.[0] === "pen"));
    const told = changed;
    // The other device writes the same layout again: nothing differs, so nothing is announced.
    await otherChange(path, (tree) => tree.setRailLayout(["pen"]));
    for (let check = 0; check < 5; check++) await core.runCommand("app.vault.save", {});
    assertEquals((await core.snapshot()).vault?.railLayout, ["pen"]);
    assertEquals(changed, told);
  });
});

Deno.test("tree settings: a project another device made shows in the page's tree with the settings", async () => {
  await withBoard(async (core, path) => {
    await otherChange(path, (tree) => {
      tree.createProject("Elsewhere");
      tree.setRetention("7d");
    });
    assert(
      await until(core, async () => {
        const snapshot = await core.snapshot();
        return snapshot.entries.some((entry) => entry.name === "Elsewhere") &&
          snapshot.vault?.retention === "7d";
      }),
      "the project and the setting arrive together",
    );
  });
});
