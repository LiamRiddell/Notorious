/**
 * @module
 * The guard for the public build (ADR-0357): a default build, with only the core plugins on, exposes
 * in the core's registry and in the MCP tool list an agent reads only notes, links, the canvas basics
 * and agents. The edits an agent can make to a board are listed here by name, so a command added
 * later has to be put in a plugin, or deliberately into this list, to reach the public build. Turning
 * a plugin on adds exactly its commands, and turning it off takes them out again; an agent connected
 * meanwhile is told each time that its tools changed, and sees them come and go however fast the
 * switch is pressed (#1546). A plugin held back as unreleased (ADR-0403) is absent in the same way,
 * and stays absent whatever the device's stored choice, the environment value or `app.plugin.set`
 * say.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  featureOfCommand,
  FEATURES,
  isFeatureUnreleased,
  kindsOf,
  type PluginId,
  pluginOfCommand,
  PLUGINS,
  writeStoredOverrides,
} from "@notorious/plugins";
import { createRegistry } from "@notorious/commands";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { inProcessPair } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppCoreOptions } from "../src/appCoreOptions.ts";
import { PLUGINS_SETTING } from "../src/pluginSettings.ts";
import { removeWithRetry } from "#test-kit";

/**
 * The edits to a board a default build offers, and nothing else: notes, text, links and the canvas
 * basics (move, resize, rotate, style, lock, fold, remove, clear, paste, duplicate, background).
 */
const PUBLIC_EDITS = [
  "board.background.set",
  "board.block.add",
  // Clear content is a canvas basic on every kind's menu (ADR-0417 N1, #1974).
  "board.block.clear_content",
  "board.block.collapse",
  "board.block.convert",
  "board.block.duplicate",
  "board.block.expand",
  "board.block.fold",
  "board.block.link",
  "board.block.lock",
  "board.block.move",
  "board.block.original_size",
  // Points a heavy block at its content document (ADR-0404 addendum, #1663): a core command.
  "board.block.point",
  "board.block.remove",
  "board.block.rename",
  "board.block.reparent",
  "board.block.resize",
  // Puts blocks back at the exact stacking keys they had, which taking an agent's work back uses
  // whatever plugins are on (ADR-0671): a core command, so it never depends on a plugin.
  "board.block.restack",
  "board.block.rotate",
  "board.block.style",
  "board.block.unlock",
  "board.block.unlock_all",
  "board.blocks.format",
  "board.blocks.paste",
  "board.clipboard.paste",
  "board.link.convert",
  "board.link.retarget",
  "board.startview.clear",
  "board.startview.set",
  "board.style.paste",
  "board.text.check",
  "board.text.delete",
  "board.text.format",
  "board.text.insert",
  "board.text.list",
  "board.text.replace",
  "board.text.scale",
];

/**
 * An app state whose device turned every optional plugin off. The public alpha starts with the
 * plugins it ships on (ADR-0424), so the guards of what a plugin that is off offers start here.
 */
async function everyPluginOff(): Promise<MemoryAppState> {
  const state = new MemoryAppState();
  const off = PLUGINS.filter((plugin) => !plugin.core).map((plugin): [PluginId, boolean] => [
    plugin.id,
    false,
  ]);
  await state.setSetting(PLUGINS_SETTING, writeStoredOverrides(new Map(off)));
  return state;
}

/**
 * Runs `body` with a core as the shipped app starts it, on `appState` (by default a device that
 * turned every optional plugin off) with `extra` options when given, and closes it after.
 */
async function inDefaultBuild(
  body: (core: AppCore) => Promise<void>,
  given?: MemoryAppState,
  extra: Partial<AppCoreOptions> = {},
): Promise<void> {
  const appState = given ?? await everyPluginOff();
  const root = await Deno.makeTempDir({ prefix: "notorious-default-" });
  const core = await AppCore.start(
    {
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginDefaults: "public",
      ...extra,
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

Deno.test("a default build registers only the core's commands, and the edits an agent can make are the listed ones", async () => {
  await inDefaultBuild((core) => {
    const names = core.commands.list().map((command) => command.name);
    const everything = createRegistry().list().map((command) => command.name);
    // A core command a held feature owns is absent too (ADR-0421): Find and replace, for one.
    assertEquals(
      names,
      everything.filter((name) =>
        pluginOfCommand(name) === undefined && featureOfCommand(name) === undefined
      ),
    );
    assertEquals(
      core.commands.list().filter((command) => command.kind === "edit").map((command) =>
        command.name
      ),
      PUBLIC_EDITS,
    );
    for (const plugin of PLUGINS.filter((one) => !one.core)) {
      for (const name of everything.filter((one) => pluginOfCommand(one) === plugin.id)) {
        assertEquals(core.commands.get(name), undefined, `${plugin.id}: ${name}`);
      }
    }
    return Promise.resolve();
  });
});

Deno.test("an agent in a default build is offered no tool of a plugin that is off", async () => {
  await inDefaultBuild(async (core) => {
    const gateway = new McpGateway({
      registry: core.commands,
      boards: { list: () => [] },
      connect: () => inProcessPair()[1],
    });
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
    const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
    assert(session instanceof AgentSession);
    gateway.attach(session, () => {});
    const listed = JSON.stringify(
      await gateway.handle(session, {
        kind: "request",
        request: { id: 2, method: "tools/list", params: {} },
      }),
    );
    const everything = createRegistry().list().map((command) => command.name);
    for (const name of everything.filter((one) => pluginOfCommand(one) !== undefined)) {
      assertFalse(listed.includes(`"${name.replaceAll(".", "_")}"`), name);
    }
    assert(listed.includes('"board_block_add"') && listed.includes('"board_find"'));
    await gateway.closeAll();
  });
});

Deno.test("turning a plugin on adds exactly its commands to the build, and turning it off takes them out", async () => {
  await inDefaultBuild(async (core) => {
    const before = core.commands.list().map((command) => command.name);
    // Any released optional plugin with no dependency that still has commands in the shared
    // packages and off in this build; a plugin package's own commands reach the core only through
    // the app's composition, so which plugin this is changes as features move.
    const shared = createRegistry().list().map((command) => command.name);
    const plugin = PLUGINS.find((manifest) =>
      manifest.availability === "released" && manifest.dependsOn.length === 0 &&
      shared.some((name) =>
        pluginOfCommand(name) === manifest.id && !before.includes(name) && !isHeld(name)
      )
    );
    assert(plugin !== undefined, "an optional plugin is still in the shared packages");
    // A command a held feature owns is never registered, so a plugin's turning on adds the rest.
    const owned = shared.filter((name) => pluginOfCommand(name) === plugin.id && !isHeld(name));
    assert(owned.length > 0, "the chosen plugin owns a command that is not held");
    await core.runCommand("app.plugin.set", { name: plugin.id, value: "on" });
    assertEquals(
      core.commands.list().map((command) => command.name).filter((name) => !before.includes(name)),
      owned,
    );
    await core.runCommand("app.plugin.set", { name: plugin.id, value: "off" });
    assertEquals(core.commands.list().map((command) => command.name), before);
  });
});

/**
 * Whether a held feature owns the command, so a build that holds it never registers it (ADR-0421).
 */
function isHeld(name: string): boolean {
  return isFeatureUnreleased(featureOfCommand(name)?.id);
}

/**
 * A released optional plugin with no dependency whose commands are in the shared packages and off
 * in `core`, with those commands; which plugin it is changes as features move.
 */
function sharedPlugin(core: AppCore): { readonly id: string; readonly owned: readonly string[] } {
  const before = core.commands.list().map((command) => command.name);
  const shared = createRegistry().list().map((command) => command.name);
  const plugin = PLUGINS.find((manifest) =>
    manifest.availability === "released" && manifest.dependsOn.length === 0 &&
    shared.some((name) =>
      pluginOfCommand(name) === manifest.id && !before.includes(name) && !isHeld(name)
    )
  );
  assert(plugin !== undefined, "an optional plugin is still in the shared packages");
  const owned = shared.filter((name) => pluginOfCommand(name) === plugin.id && !isHeld(name));
  assert(owned.length > 0, "the chosen plugin owns a command that is not held");
  return { id: plugin.id, owned };
}

/**
 * An agent connected to `core`'s registry through the gateway, the methods its client is sent and
 * a way to ask the gateway.
 */
function connectedAgent(core: AppCore) {
  const gateway = new McpGateway({
    registry: core.commands,
    boards: { list: () => [] },
    connect: () => inProcessPair()[1],
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  const notices: string[] = [];
  gateway.attach(session, (message) => notices.push(String(message["method"])));
  let next = 2;
  const ask = async (method: string, params: Record<string, unknown>): Promise<string> =>
    JSON.stringify(
      await gateway.handle(session, { kind: "request", request: { id: next++, method, params } }),
    );
  return { gateway, notices, ask };
}

Deno.test("an agent connected while a plugin turns on and off is told each time, and sees its tools come and go", async () => {
  await inDefaultBuild(async (core) => {
    const plugin = sharedPlugin(core);
    const { gateway, notices, ask } = connectedAgent(core);
    const tools = plugin.owned.map((name) => `"${name.replaceAll(".", "_")}"`);
    const first = await listed(ask);
    assertFalse(tools.some((tool) => first.includes(tool)), "none while it is off");
    await core.runCommand("app.plugin.set", { name: plugin.id, value: "on" });
    assertEquals(notices, ["notifications/tools/list_changed"]);
    const on = await listed(ask);
    assert(tools.some((tool) => on.includes(tool)), "its tools once it is on");
    await core.runCommand("app.plugin.set", { name: plugin.id, value: "off" });
    assertEquals(notices.length, 2, "told again as it goes off");
    assertEquals(await listed(ask), first, "the same tools as before it was turned on");
    // A call the agent had listed while the plugin was on is refused now, and the session goes on.
    const [name = ""] = plugin.owned;
    const called = await ask("tools/call", { name: name.replaceAll(".", "_"), arguments: {} });
    assert(called.includes("error") || called.includes("isError"), called);
    assert((await ask("tools/list", {})).includes('"board_block_add"'), "the core's tools stay");
    await gateway.closeAll();
  });
});

/**
 * The tools the agent is given now, as text, without the request's id.
 */
async function listed(
  ask: (method: string, params: Record<string, unknown>) => Promise<string>,
): Promise<string> {
  return (await ask("tools/list", {})).replace(/"id":\d+/, "");
}

Deno.test("adversarial: a plugin turned on and off twenty times while an agent is connected leaves the same tools", async () => {
  await inDefaultBuild(async (core) => {
    const plugin = sharedPlugin(core);
    const { gateway, notices, ask } = connectedAgent(core);
    const first = await listed(ask);
    const before = core.commands.list().map((command) => command.name);
    // Each switch is awaited in turn, as Labs sends them, however fast they come.
    for (let step = 0; step < 20; step++) {
      await core.runCommand("app.plugin.set", { name: plugin.id, value: "on" });
      await core.runCommand("app.plugin.set", { name: plugin.id, value: "off" });
    }
    assertEquals(notices.length, 40, "every change is told");
    assertEquals(core.commands.list().map((command) => command.name), before);
    assertEquals(await listed(ask), first);
    await gateway.closeAll();
  });
});

Deno.test("an unreleased plugin stays out of a default build whatever a choice, the environment or a command says", async () => {
  const held = PLUGINS.filter((plugin) => plugin.availability === "unreleased");
  assert(held.length > 0, "one plugin at least is held back");
  // The device turned every released optional plugin off and chose each held one on, and the
  // environment value names each held one too.
  const state = new MemoryAppState();
  const choices = PLUGINS.filter((plugin) => !plugin.core).map((plugin): [PluginId, boolean] => [
    plugin.id,
    plugin.availability === "unreleased",
  ]);
  await state.setSetting(PLUGINS_SETTING, writeStoredOverrides(new Map(choices)));
  await inDefaultBuild(
    async (core) => {
      const before = core.commands.list().map((command) => command.name);
      for (const plugin of held) {
        // Labs' command is refused, and none of its commands or kinds reach the registry.
        await assertRejects(() =>
          core.runCommand("app.plugin.set", { name: plugin.id, value: "on" })
        );
        for (const name of createRegistry().list().map((command) => command.name)) {
          if (pluginOfCommand(name) === plugin.id) assertEquals(core.commands.get(name), undefined);
        }
        for (const kind of kindsOf(plugin.id)) {
          const block = { id: "b1", kind, x: 0, y: 0, w: 48, h: 48 };
          const refused = core.commands.refusal("board.block.add", { block });
          assert(refused !== null && refused.includes(plugin.id), `${plugin.id}: ${kind}`);
        }
        assertEquals((await core.snapshot()).plugins?.enabled[plugin.id], false, plugin.id);
      }
      // The build is the public one still: the same commands, and the listed edits alone.
      assertEquals(core.commands.list().map((command) => command.name), before);
      assertEquals(
        core.commands.list().filter((command) => command.kind === "edit").map((command) =>
          command.name
        ),
        PUBLIC_EDITS,
      );
    },
    state,
    { plugins: held.map((plugin) => plugin.id).join(" ") },
  );
});

/**
 * The plugins the public alpha holds back until their own releases (the owner's choice for 0.33.0,
 * docs/releases.md).
 */
const ALPHA_HOLDS = ["stamps", "tables", "diagrams", "layers", "tags", "voting", "sync"];

Deno.test("the public alpha's core holds back exactly the owner's list, and no agent is offered any of it", async () => {
  await inDefaultBuild(async (core) => {
    assertEquals((await core.snapshot()).plugins?.unreleased, ALPHA_HOLDS);
    // Every plugin that ships turned on, the held ones' tools still stay out.
    for (const plugin of PLUGINS.filter((one) => !one.core && one.availability === "released")) {
      await core.runCommand("app.plugin.set", { name: plugin.id, value: "on" });
    }
    const { gateway, ask } = connectedAgent(core);
    const tools = await listed(ask);
    for (const name of createRegistry().list().map((command) => command.name)) {
      const owner = pluginOfCommand(name);
      if (owner !== undefined && ALPHA_HOLDS.includes(owner)) {
        assertFalse(tools.includes(`"${name.replaceAll(".", "_")}"`), name);
      }
    }
    await gateway.closeAll();
  });
});

Deno.test("a development run's developer switch opens the held plugins", async () => {
  await inDefaultBuild(
    async (core) => {
      assertEquals((await core.snapshot()).plugins?.unreleased, []);
      await core.runCommand("app.plugin.set", { name: "tables", value: "on" });
      const block = { id: "b1", kind: "table", x: 0, y: 0, w: 48, h: 48 };
      assertEquals(core.commands.refusal("board.block.add", { block }), null);
    },
    new MemoryAppState(),
    { unreleasedPlugins: true },
  );
});

/**
 * The plugins the public alpha starts with on: the core's and the owner's ship list (ADR-0424).
 */
const ALPHA_SHIPS = [
  "canvas",
  "notes",
  "links",
  "search",
  "markdownExport",
  "vault",
  "agents",
  "stickies",
  "shapes",
  "frames",
  "drawings",
  "images",
  "groups",
  "connectors",
  "subBoards",
  "arranging",
  "templates",
  "presentations",
  "comments",
  "presence",
  "timers",
  "history",
  "solve",
  "aiAgent",
  "encryption",
  "exportExtras",
];

Deno.test("a fresh device in the public alpha starts with exactly the ship list on, and every held plugin off", async () => {
  await inDefaultBuild(async (core) => {
    const enabled = (await core.snapshot()).plugins?.enabled ?? {};
    assertEquals(
      PLUGINS.filter((plugin) => enabled[plugin.id] === true).map((one) => one.id),
      ALPHA_SHIPS,
    );
    for (const id of ALPHA_HOLDS) assertEquals(enabled[id], false, id);
    // The shipping plugins' shared commands are there from the start, and no held plugin's, nor a
    // held feature's inside a shipping plugin (ADR-0421).
    const everything = createRegistry().list().map((command) => command.name);
    for (const name of everything) {
      const owner = pluginOfCommand(name);
      if (owner === undefined) continue;
      const feature = featureOfCommand(name);
      const held = feature !== undefined && isFeatureUnreleased(feature.id);
      const expected = ALPHA_SHIPS.includes(owner) && !held;
      assertEquals(core.commands.get(name) !== undefined, expected, `${owner}: ${name}`);
    }
  }, new MemoryAppState());
});

Deno.test("the MVP's hide pass: every command of a held feature is absent from the shipped build and from an agent's tool list, row by row", async () => {
  await inDefaultBuild(async (core) => {
    // An agent connects with the whole board in scope, as an outside agent does.
    const gateway = new McpGateway({
      registry: core.commands,
      boards: { list: () => [] },
      connect: () => inProcessPair()[1],
    });
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
    const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
    assert(session instanceof AgentSession);
    gateway.attach(session, () => {});
    // The tool list the agent reads, as one text.
    const listed = JSON.stringify(
      await gateway.handle(session, {
        kind: "request",
        request: { id: 2, method: "tools/list", params: {} },
      }),
    );
    // A positive control: an empty list could not fail the checks below.
    assert(listed.includes('"board_block_move"'), "the list names the tools that stay");
    const held = FEATURES.filter((feature) => feature.commands.length > 0);
    assert(held.some((feature) => feature.id === "search.findReplace"), "Find and replace is held");
    // Each command is gone from the registry and from the list, and its table row names it.
    for (const feature of held) {
      for (const name of feature.commands) {
        assertEquals(core.commands.get(name), undefined, `${feature.id}: ${name} is registered`);
        assertFalse(listed.includes(`"${name.replaceAll(".", "_")}"`), `${feature.id}: ${name}`);
        assertEquals(featureOfCommand(name)?.id, feature.id, name);
      }
    }
    await gateway.closeAll();
  }, new MemoryAppState());
});
