/**
 * @module
 * The owner's decisions on the plugin defaults (ADR-0362, #1566), through a real core of the public
 * build: an import keeps blocks of a plugin that is off while an ordinary run is refused; board
 * exports are core and a picture or a PDF needs the export extras plugin; an encrypted vault turns
 * the encryption plugin on as it opens, and nothing turns it off while it is open (Labs' switch, an
 * agent's command, the developer's environment value); presence is one plugin. The public alpha
 * starts with every shipped plugin on (ADR-0424), so each test begins on a device that turned off
 * the plugin it is about, as a person can in Labs.
 */
// Every plugin owns its commands and kinds in its own model entry, joined as the app joins them.
import "#every-plugin-model";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { type PluginId, pluginOfCommand, writeStoredOverrides } from "@notorious/plugins";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PLUGINS_SETTING, PluginSettings } from "../src/pluginSettings.ts";
import { boardInProject } from "./projectKit.ts";
import { standInSecrets } from "./fixtures/standInSecrets.ts";

/**
 * An app state whose device turned `off` off in Labs.
 */
async function turnedOff(off: readonly PluginId[]): Promise<MemoryAppState> {
  const state = new MemoryAppState();
  const choices = new Map(off.map((id): [PluginId, boolean] => [id, false]));
  await state.setSetting(PLUGINS_SETTING, writeStoredOverrides(choices));
  return state;
}

/**
 * A public-build core in a folder of its own, with a stand-in key store, on a device that turned
 * `off` off, closed after `body`.
 */
async function withCore(
  off: readonly PluginId[],
  body: (core: AppCore, root: string) => Promise<void>,
  environment?: string,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-defaults-" }));
  const core = await AppCore.start({
    appState: await turnedOff(off),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "journal"),
    secrets: standInSecrets().port,
    pluginDefaults: "public",
    ...(environment === undefined ? {} : { plugins: environment }),
  }, () => newId());
  try {
    await body(core, root);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

const FRAME = { id: "t1", kind: "frame", x: 0, y: 0, w: 480, h: 220, title: "Costs" };

Deno.test("an import keeps a block of a plugin that is off; an ordinary run is refused", async () => {
  await withCore(["frames"], async (core, root) => {
    await core.runCommand("app.vault.create", { name: "Plain", location: join(root, "Documents") });
    const board = present((await boardInProject(core, "Trip")).board, "Trip");
    const add = [{ command: "board.block.add", input: { block: FRAME } }];
    const refused = await core.run(board, add, null);
    assert(!refused.ok && refused.code === "not_allowed", JSON.stringify(refused));
    const imported = await core.run(board, add, null, null, true);
    assert(imported.ok, JSON.stringify(imported));
  });
});

Deno.test("board exports are core, and a picture, a JPG, a PDF or the board SVG needs the export extras plugin", async () => {
  await withCore(["exportExtras"], async (core, root) => {
    await core.runCommand("app.vault.create", { name: "Plain", location: join(root, "Documents") });
    const board = present((await boardInProject(core, "Trip")).board, "Trip");
    const out = join(root, "Exports");
    await Deno.mkdir(out);
    for (const format of ["canvas", "markdown", "csv"]) {
      await core.runCommand("app.board.export", { board, format, folder: out });
    }
    for (const format of ["png", "jpg", "pdf", "boardsvg"]) {
      const refused = await assertRejects(() =>
        core.runCommand("app.board.export", { board, format, folder: out })
      );
      assert(String(refused).includes("Export extras"), `${format}: ${String(refused)}`);
    }
  });
});

Deno.test("an encrypted vault turns encryption on as it opens, and nothing turns it off while open", async () => {
  await withCore(["encryption"], async (core, root) => {
    assertEquals((await core.snapshot()).plugins?.enabled["encryption"], false, "off at first");
    await core.runCommand("app.vault.create", {
      name: "Secret",
      location: join(root, "Documents"),
      encrypted: true,
    });
    const plugins = (await core.snapshot()).plugins;
    assertEquals(plugins?.enabled["encryption"], true, "on with the encrypted vault open");
    assertEquals(plugins?.required, ["encryption"], "Labs shows it locked on");
    // Labs' switch and an agent's command are the same registered command, refused by name.
    for (const value of ["off", "default"]) {
      const refused = await assertRejects(() =>
        core.runCommand("app.plugin.set", { name: "encryption", value })
      );
      assert(String(refused).includes("stays on"), String(refused));
    }
    assertEquals((await core.snapshot()).plugins?.enabled["encryption"], true);
  });
});

Deno.test("a developer's environment value cannot force encryption off while an encrypted vault is open", async () => {
  await withCore([], async (core, root) => {
    assertEquals((await core.snapshot()).plugins?.enabled["encryption"], false);
    await core.runCommand("app.vault.create", {
      name: "Secret",
      location: join(root, "Documents"),
      encrypted: true,
    });
    assertEquals((await core.snapshot()).plugins?.enabled["encryption"], true);
  }, "-encryption");
});

Deno.test("the settings follow the open vaults: required while one is encrypted, back after", () => {
  const settings = new PluginSettings(true);
  // The device turned encryption off, as a person can while no encrypted vault is open.
  settings.host.replaceStored(new Map([["encryption", false]]));
  let encrypted = false;
  settings.watchEncryption(() => encrypted);
  assertEquals(settings.host.isEnabled("encryption"), false);
  encrypted = true;
  settings.refreshRequired();
  assert(settings.host.isRequired("encryption") && settings.host.isEnabled("encryption"));
  encrypted = false;
  settings.refreshRequired();
  assertEquals(settings.host.isEnabled("encryption"), false, "no plaintext path was opened");
});

Deno.test("presence is one plugin: following, summoning, saying and reactions", () => {
  for (const name of ["app.view.follow", "app.view.summon", "app.view.say", "board.block.react"]) {
    assertEquals(pluginOfCommand(name), "presence", name);
  }
});
