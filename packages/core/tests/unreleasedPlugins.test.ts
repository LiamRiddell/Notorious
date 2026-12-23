/**
 * @module
 * The core holds an unreleased plugin back (ADR-0403): in the public build, a stored choice of on,
 * a developer's environment value of on (the plugin's id or `all`) and `app.plugin.set` all leave
 * the stamps off, the last refused with `plugin.unreleased` and the choice never kept; an agent is
 * offered no way to turn it on. The developer switch opens it, and only for a development run: a
 * start that sets the switch without `development`, as a shipped build would, is ignored.
 */
// Every plugin owns its commands and kinds in its own model entry, joined as the app joins them.
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { PLUGINS } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { isNotoriousError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { type AppCoreOptions } from "../src/appCoreOptions.ts";
import type { CoreStart } from "../src/coreMessages.ts";
import { pluginOptionsOf } from "../src/coreParts.ts";
import { NO_COMPOSITION } from "../src/corePluginOptions.ts";
import { PLUGINS_SETTING } from "../src/pluginSettings.ts";
import { removeWithRetry } from "#test-kit";

/**
 * Starts a core of the public build on `state` with `extra` options, hands it to `body` and
 * closes it after.
 */
async function withCore(
  state: MemoryAppState,
  extra: Partial<AppCoreOptions>,
  body: (core: AppCore) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-unreleased-" });
  const core = await AppCore.start(
    {
      appState: state,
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

/**
 * A state whose stored choices turn the stamps on, as a device that had them on would.
 */
async function stampsChosen(): Promise<MemoryAppState> {
  const state = new MemoryAppState();
  await state.setSetting(PLUGINS_SETTING, JSON.stringify({ stamps: true, groups: false }));
  return state;
}

Deno.test("a stored choice of on leaves an unreleased plugin off, and the snapshot names it", async () => {
  await withCore(await stampsChosen(), {}, async (core) => {
    const { plugins } = await core.snapshot();
    assertEquals(plugins?.enabled["stamps"], false);
    assertEquals(plugins?.enabled["groups"], false, "a released plugin's choice still counts");
    // The snapshot names every plugin held back (ADR-0424), the chosen one among them.
    const held = PLUGINS.filter((plugin) => plugin.availability === "unreleased");
    assertEquals(plugins?.unreleased, held.map((plugin) => plugin.id));
    assert(plugins?.unreleased?.includes("stamps"));
  });
});

Deno.test("an environment value of on leaves it off and does not pin it", async () => {
  for (const environment of ["stamps", "+stamps", "all", "none stamps"]) {
    await withCore(new MemoryAppState(), { plugins: environment }, async (core) => {
      const { plugins } = await core.snapshot();
      assertEquals(plugins?.enabled["stamps"], false, environment);
      assertFalse(plugins?.pinned.includes("stamps"), environment);
    });
  }
});

Deno.test("app.plugin.set refuses it with plugin.unreleased, keeps no choice and changes nothing", async () => {
  const state = new MemoryAppState();
  await withCore(state, {}, async (core) => {
    for (const value of ["on", "off", "default"]) {
      const error = await assertRejects(() =>
        core.runCommand("app.plugin.set", { name: "stamps", value })
      );
      assert(isNotoriousError(error, "plugin.unreleased"), String(error));
      assertEquals(error.severity, "refusal");
      assertEquals(error.messageKey, "error.plugin.unreleased");
      assert(error.message.includes("later release"), error.message);
    }
    assertEquals(await state.getSetting(PLUGINS_SETTING), undefined, "nothing kept");
    assertEquals((await core.snapshot()).plugins?.enabled["stamps"], false);
  });
});

Deno.test("an MCP agent is offered no app.plugin.set and cannot call it, by its tool or in a batch", async () => {
  await withCore(new MemoryAppState(), {}, async (core) => {
    // An agent with the widest scope, through the gateway the agents' endpoint serves.
    const gateway = new McpGateway({
      registry: core.commands,
      boards: { list: () => [] },
      connect: () => inProcessPair()[1],
    });
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
    const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
    assert(session instanceof AgentSession);
    gateway.attach(session, () => {});
    const ask = async (id: number, method: string, params: Readonly<Record<string, unknown>>) =>
      JSON.stringify(
        await gateway.handle(session, { kind: "request", request: { id, method, params } }),
      );
    // Its tool list offers nothing that switches a plugin or comes from the stamps.
    const listed = await ask(2, "tools/list", {});
    assertFalse(listed.includes('"app_plugin_set"'));
    assertFalse(listed.includes("stamp_"), "no tool of the stamps plugin");
    // Calling it by its tool name and inside a batch both leave the stamps off.
    const input = { name: "stamps", value: "on" };
    await ask(3, "tools/call", { name: "app_plugin_set", arguments: input });
    await ask(4, "tools/call", {
      name: "board_batch",
      arguments: { board: "b", commands: [{ command: "app.plugin.set", input }] },
    });
    assertEquals((await core.snapshot()).plugins?.enabled["stamps"], false);
    await gateway.closeAll();
  });
});

Deno.test("the developer switch opens it: Labs' command turns it on and the snapshot holds nothing back", async () => {
  await withCore(await stampsChosen(), { unreleasedPlugins: true }, async (core) => {
    const { plugins } = await core.snapshot();
    assertEquals(plugins?.enabled["stamps"], true, "the stored choice counts");
    assertEquals(plugins?.unreleased, []);
    await core.runCommand("app.plugin.set", { name: "stamps", value: "off" });
    assertEquals((await core.snapshot()).plugins?.enabled["stamps"], false);
  });
});

/**
 * A start message as the host sends it, with `extra` fields.
 */
function startOf(extra: Partial<CoreStart>): CoreStart {
  return {
    type: "start",
    appFolder: "C:\\Notorious",
    person: "Sam",
    home: "C:\\Users\\Sam",
    folderDialog: false,
    build: "build",
    agentPort: null,
    ...extra,
  };
}

Deno.test("a shipped build's start ignores the switch: only a development run's start sets it", () => {
  const options = (extra: Partial<CoreStart>) => pluginOptionsOf(startOf(extra), NO_COMPOSITION);
  assertEquals(options({ unreleasedPlugins: true }).unreleasedPlugins, undefined);
  assertEquals(
    options({ unreleasedPlugins: true, development: false }).unreleasedPlugins,
    undefined,
  );
  assertEquals(options({ development: true }).unreleasedPlugins, undefined);
  assertEquals(
    options({ unreleasedPlugins: false, development: true }).unreleasedPlugins,
    undefined,
  );
  assertEquals(options({ unreleasedPlugins: true, development: true }).unreleasedPlugins, true);
  assertEquals(options({}).pluginDefaults, "public");
});
