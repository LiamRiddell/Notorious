/**
 * Settings, Labs in the core (ADR-0357): `app.plugin.set` turns a plugin on or off, keeps the
 * choice before it counts, tells every window through the app snapshot, and refuses a name that
 * is no plugin, a core plugin, a plugin a developer's environment value pins and a value that is
 * no choice. A stored value from another build or a hostile one reads as the defaults. The public
 * alpha starts with every shipped plugin on and every held one off (ADR-0424), so Labs' switch is
 * shown on a shipped plugin a person turns off.
 */
// Every plugin owns its commands and kinds in its own model entry, joined as the app joins them.
import "#every-plugin-model";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { PLUGINS } from "@notorious/plugins";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PLUGINS_SETTING } from "../src/pluginSettings.ts";

/**
 * Starts a core on `state` in a folder of its own and hands it to `body`, closing it after.
 */
async function withCore(
  state: MemoryAppState,
  environment: string | undefined,
  body: (core: AppCore) => Promise<void>,
  everything = false,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-plugins-" });
  const core = await AppCore.start(
    {
      appState: state,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginDefaults: everything ? "all" : "public",
      ...(environment === undefined ? {} : { plugins: environment }),
    },
    () => newId(),
  );
  try {
    await body(core);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * An app state whose device turned `off` off in Labs.
 */
async function turnedOff(...off: string[]): Promise<MemoryAppState> {
  const state = new MemoryAppState();
  await state.setSetting(
    PLUGINS_SETTING,
    JSON.stringify(Object.fromEntries(off.map((id) => [id, false]))),
  );
  return state;
}

Deno.test("a new core's snapshot has the core and shipped plugins on and every held plugin off", async () => {
  await withCore(new MemoryAppState(), undefined, async (core) => {
    const { plugins } = await core.snapshot();
    assert(plugins !== undefined);
    const on = Object.entries(plugins.enabled).filter(([, enabled]) => enabled).map(([id]) => id);
    const shipped = PLUGINS.filter((plugin) => plugin.availability !== "unreleased");
    assertEquals(on, shipped.map((plugin) => plugin.id));
    assertEquals(plugins.pinned, []);
  });
});

Deno.test("app.plugin.set turns a plugin off and on, keeps it across a restart and puts it back with default", async () => {
  const state = new MemoryAppState();
  await withCore(state, undefined, async (core) => {
    await core.runCommand("app.plugin.set", { name: "groups", value: "off" });
    assertEquals((await core.snapshot()).plugins?.enabled["groups"], false);
  });
  await withCore(state, undefined, async (core) => {
    assertEquals((await core.snapshot()).plugins?.enabled["groups"], false, "kept");
    await core.runCommand("app.plugin.set", { name: "groups", value: "default" });
    assertEquals((await core.snapshot()).plugins?.enabled["groups"], true, "its default is on");
    await core.runCommand("app.plugin.set", { name: "groups", value: "off" });
    await core.runCommand("app.plugin.set", { name: "groups", value: "on" });
    assertEquals((await core.snapshot()).plugins?.enabled["groups"], true);
  });
});

Deno.test("app.plugin.set refuses an unknown plugin, a core plugin, prototype words and a bad value", async () => {
  await withCore(new MemoryAppState(), undefined, async (core) => {
    for (const name of [...PROTOTYPE_WORDS, "imaginary", "Groups", "notes", "agents"]) {
      await assertRejects(() => core.runCommand("app.plugin.set", { name, value: "off" }), Error);
    }
    for (const value of ["yes", "", "OFF", "off ", "false"]) {
      await assertRejects(() => core.runCommand("app.plugin.set", { name: "groups", value }));
    }
    assertEquals((await core.snapshot()).plugins?.enabled["groups"], true);
  });
});

Deno.test("a developer's environment value pins a plugin: Labs cannot change it", async () => {
  await withCore(await turnedOff("shapes"), "shapes -groups", async (core) => {
    const { plugins } = await core.snapshot();
    assertEquals(plugins?.enabled["shapes"], true, "the environment wins over the choice");
    assertEquals(plugins?.enabled["groups"], false);
    assertEquals(plugins?.pinned, ["shapes", "groups"]);
    await assertRejects(() => core.runCommand("app.plugin.set", { name: "shapes", value: "off" }));
    await assertRejects(() => core.runCommand("app.plugin.set", { name: "groups", value: "on" }));
    await core.runCommand("app.plugin.set", { name: "images", value: "off" });
    assertEquals((await core.snapshot()).plugins?.enabled["images"], false);
  });
});

Deno.test("a stored value that is hostile, from another build or not text reads as the defaults", async () => {
  for (const stored of ["{", "[1]", '{"__proto__":false}', '{"groups":"no"}', 7, true, null]) {
    const state = new MemoryAppState();
    await state.setSetting(PLUGINS_SETTING, stored);
    await withCore(state, undefined, async (core) => {
      const { plugins } = await core.snapshot();
      assertEquals(plugins?.enabled["groups"], true, JSON.stringify(stored));
      assertEquals(plugins?.enabled["tables"], false, JSON.stringify(stored));
      assertEquals(plugins?.enabled["notes"], true);
    });
  }
  // A known plugin's choice counts beside a name from another build.
  const state = new MemoryAppState();
  await state.setSetting(PLUGINS_SETTING, '{"groups":false,"hologram":true}');
  await withCore(state, undefined, async (core) => {
    assertEquals((await core.snapshot()).plugins?.enabled["groups"], false);
  });
});

Deno.test("turning a plugin on tells every window that the app changed", async () => {
  await withCore(new MemoryAppState(), undefined, async (core) => {
    const heard: string[] = [];
    core.listen((event) => void heard.push(event.type));
    await core.runCommand("app.plugin.set", { name: "timers", value: "off" });
    assert(heard.includes("app.changed"), "turned off");
    heard.length = 0;
    await core.runCommand("app.plugin.set", { name: "timers", value: "on" });
    assert(heard.includes("app.changed"), "turned on");
  });
});

Deno.test("the core's commands follow the plugins: a hidden command cannot be run, a hidden kind cannot be added", async () => {
  await withCore(await turnedOff("connectors"), undefined, async (core) => {
    assertEquals(core.commands.get("board.connector.add"), undefined);
    assert(core.commands.get("board.block.add") !== undefined);
    const hiddenApp = await assertRejects(() =>
      core.runCommand("app.storage.pause", { backend: "x", paused: true })
    );
    assert(String(hiddenApp).includes("is not a vault or app command"), String(hiddenApp));
    const board = "01JB8Q00000000000000000BRD";
    const table = { id: "t1", kind: "table", x: 0, y: 0, w: 480, h: 220 };
    const refused = await core.run(board, [{ command: "board.block.add", input: table }], null);
    assert(!refused.ok && refused.code === "not_allowed", JSON.stringify(refused));
    const missing = await core.run(board, [{ command: "board.connector.add", input: {} }], null);
    assert(!missing.ok && missing.message.includes("no command named"), JSON.stringify(missing));
    // A command whose plugin is off reads as missing, like one no build has (#1567).
    assert(!missing.ok && missing.code === "missing", JSON.stringify(missing));
    await core.runCommand("app.plugin.set", { name: "connectors", value: "on" });
    assert(core.commands.get("board.connector.add") !== undefined, "turned on at run time");
    await core.runCommand("app.plugin.set", { name: "connectors", value: "off" });
    assertEquals(core.commands.get("board.connector.add"), undefined, "and off again");
  });
});

Deno.test("a core made without the shell starts with every plugin on, and Labs can still turn one off", async () => {
  await withCore(new MemoryAppState(), undefined, async (core) => {
    assertEquals((await core.snapshot()).plugins?.enabled["connectors"], true);
    assert(core.commands.get("board.connector.add") !== undefined);
    await core.runCommand("app.plugin.set", { name: "connectors", value: "off" });
    assertEquals(core.commands.get("board.connector.add"), undefined);
  }, true);
});
