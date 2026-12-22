/**
 * @module
 * The plugins below the open vault's floor (ADR-0408 §2) as the core keeps them for the page: the
 * floors the vault worker reads are turned into the plugins this build runs below, sorted and
 * each once, the page is told only when the list changed, and a vault worker that cannot answer
 * (the fault injected here) is logged and leaves the list as it was. Hostile: a floor named for a
 * prototype word, a look-alike, a plugin this build has never heard of, a floor this build meets
 * and an answer that throws.
 */
import "#every-plugin-model";
import { assertEquals, assertFalse, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { pluginVersion } from "@notorious/plugins";
import { IOError } from "@notorious/validation/errors";
import type { VaultRecord } from "@notorious/vault";
import { VaultFloors } from "../src/vaultFloors.ts";
import { AttachedVault, type AttachedVaultEvent, HEALTHY } from "../src/attachedVault.ts";
import type { VaultThread } from "../src/vaultThread.ts";
import {
  keepOutdated,
  type OutdatedHolder,
  outdatedOf,
  readOutdated,
  sameOutdated,
} from "../src/outdatedPlugins.ts";

/**
 * A floor one version above what this build runs, for `plugin`.
 */
function above(plugin: string): readonly [string, number] {
  return [plugin, pluginVersion(plugin) + 1];
}

Deno.test("a floor above what this build runs is outdated, and one it meets is not", () => {
  const floors = new Map<string, number>([above("tables"), [
    "stickies",
    pluginVersion("stickies"),
  ]]);
  assertEquals(outdatedOf(floors), ["tables"]);
  assertEquals(outdatedOf(new Map()), []);
});

Deno.test("the plugins are sorted and each once, whatever order the ledger answered", () => {
  const first = new Map<string, number>([above("tables"), above("stamps"), above("stickies")]);
  const second = new Map<string, number>([above("stickies"), above("tables"), above("stamps")]);
  assertEquals(outdatedOf(first), ["stamps", "stickies", "tables"]);
  assertEquals(outdatedOf(first), outdatedOf(second));
});

Deno.test("hostile: a floor for a name that is no plugin's of this build is left out", () => {
  const floors = new Map<string, number>([above("tables")]);
  for (const word of PROTOTYPE_WORDS) floors.set(word, 1_000_000);
  floors.set("Tables", 1_000_000);
  floors.set(`t${String.fromCodePoint(0x430)}bles`, 1_000_000);
  floors.set("someFuturePlugin", 1_000_000);
  assertEquals(outdatedOf(floors), ["tables"]);
});

Deno.test("two lists are the same only with the same plugins in the same order", () => {
  assertEquals(sameOutdated([], []), true);
  assertEquals(sameOutdated(["tables"], ["tables"]), true);
  assertFalse(sameOutdated(["tables"], []));
  assertFalse(sameOutdated(["stamps", "tables"], ["tables", "stamps"]));
  assertFalse(sameOutdated(["tables"], ["stamps"]));
});

Deno.test("the page is told once when the list changes, and not when a read finds the same", () => {
  const vault: OutdatedHolder = { outdatedPlugins: [] };
  let told = 0;
  const changed = () => told++;
  assertFalse(keepOutdated(vault, new Map(), changed), "nothing below a floor, nothing to tell");
  assertEquals(keepOutdated(vault, new Map([above("tables")]), changed), true);
  assertEquals(vault.outdatedPlugins, ["tables"]);
  assertFalse(keepOutdated(vault, new Map([above("tables")]), changed));
  assertEquals(told, 1);
  // The floor going away, as when the vault moves on, is told too.
  assertEquals(keepOutdated(vault, new Map(), changed), true);
  assertEquals(vault.outdatedPlugins, []);
  assertEquals(told, 2);
});

Deno.test("reading the floors from the vault worker keeps what it answers", async () => {
  const vault: OutdatedHolder = { outdatedPlugins: [] };
  let told = 0;
  const floors = new VaultFloors([{
    plugin: "tables",
    version: pluginVersion("tables") + 1,
    window: true,
  }]);
  await readOutdated(vault, { floors: () => Promise.resolve(floors) }, () => told++);
  assertEquals(vault.outdatedPlugins, ["tables"]);
  assertEquals(told, 1);
});

Deno.test("fault injection: a vault worker that cannot answer is logged, never thrown, and the list stays", async () => {
  const vault: OutdatedHolder = { outdatedPlugins: ["tables"] };
  let told = 0;
  await readOutdated(vault, {
    floors: () => Promise.reject(new IOError({ message: "the vault worker is gone" })),
  }, () => told++);
  assertEquals(vault.outdatedPlugins, ["tables"]);
  assertEquals(told, 0);
  // An answer that throws as it is read, not as it is awaited.
  await readOutdated(vault, {
    floors: () => {
      throw new IOError({ message: "no worker" });
    },
  }, () => told++);
  assertEquals(vault.outdatedPlugins, ["tables"]);
  assertEquals(told, 0);
});

/**
 * An attached vault whose worker answers `floors`, with what it told the page.
 */
function attachedWith(floors: () => Promise<VaultFloors>) {
  const events: AttachedVaultEvent[] = [];
  const record: VaultRecord = {
    id: "01JB8Q00000000000000000VLT",
    name: "Trip",
    path: ".",
    lastOpened: "2026-10-25T00:00:00.000Z",
  };
  const thread: VaultThread = Object.assign(Object.create(null), {
    floors,
    heldDocuments: () => Promise.resolve([]),
    health: () => Promise.resolve(HEALTHY),
  });
  const vault = new AttachedVault(record, thread, (event) => events.push(event));
  return { vault, events };
}

Deno.test("an attached vault keeps the plugins below its floors as a board opens, and tells the page once", async () => {
  const floors = new VaultFloors([
    { plugin: "tables", version: pluginVersion("tables") + 1, window: true },
  ]);
  const { vault, events } = attachedWith(() => Promise.resolve(floors));
  assertEquals(await vault.readFloors(), floors, "the open is handed the floors it asked for");
  assertEquals(vault.outdatedPlugins, ["tables"]);
  await vault.readFloors();
  assertEquals(events, [{ type: "app.changed" }]);
});

Deno.test("an attached vault reads its floors beside watching its health, and a worker without an answer is only logged", async () => {
  const floors = new VaultFloors([
    { plugin: "stamps", version: pluginVersion("stamps") + 1, window: false },
  ]);
  const { vault } = attachedWith(() => Promise.resolve(floors));
  vault.watchHealth(1_000_000);
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  assertEquals(vault.outdatedPlugins, ["stamps"]);
  const failing = attachedWith(() => Promise.reject(new IOError({ message: "gone" })));
  failing.vault.watchHealth(1_000_000);
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  assertEquals(failing.vault.outdatedPlugins, []);
  assertEquals(failing.events, []);
  // The open itself still hears that the worker is gone, as it always did.
  await assertRejects(() => failing.vault.readFloors(), IOError);
  // Stop the timers the watches started.
  vault.stop(null);
  failing.vault.stop(null);
});
