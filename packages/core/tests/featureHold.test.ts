/**
 * @module
 * The core holds a feature back inside a plugin that ships (ADR-0421): in the public build with the
 * connectors on, the held command is absent from the registry and the MCP tool list, an agent that
 * calls it by its tool or in a batch is told it is held back until a later release, the person's
 * page is refused with `feature.unreleased`, and the snapshot names the feature. A stored choice,
 * the environment value and `app.plugin.set` naming the feature open nothing. The developer switch
 * of a development run opens it. The connectors' commands are stand-ins with the real names, as a
 * core composed with the plugin package would hold them.
 */
import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { type CommandPlugin, object } from "@notorious/commands";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { inProcessPair } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { isNotoriousError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { type AppCoreOptions } from "../src/appCoreOptions.ts";
import { PLUGINS_SETTING } from "../src/pluginSettings.ts";

/**
 * The held feature and its command.
 */
const FEATURE = "connectors.connectNear";
const HELD = "board.block.connect_near";

/**
 * A board id in the form the gateway reads.
 */
const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The connectors plugin's commands as its package would hand them in: the held one and one that
 * stays.
 */
const CONNECTORS: CommandPlugin = Object.freeze({
  plugin: "connectors",
  commands: [HELD, "board.connector.reverse"].map((name) => ({
    kind: "edit" as const,
    name,
    title: name,
    description: name,
    effect: "write" as const,
    input: object({}),
    plan: () => [],
  })),
});

/**
 * Runs `body` with a public build's core, the connectors on, and `extra` options.
 */
async function withCore(
  extra: Partial<AppCoreOptions>,
  body: (core: AppCore) => Promise<void>,
  appState = new MemoryAppState(),
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-feature-" });
  const core = await AppCore.start(
    {
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginDefaults: "public",
      plugins: "connectors",
      pluginCommands: [CONNECTORS],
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
 * An agent with the widest scope on `core`, and a way to ask its gateway.
 */
function agentOn(core: AppCore) {
  const gateway = new McpGateway({
    registry: core.commands,
    boards: { list: () => [] },
    connect: () => inProcessPair()[1],
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  let next = 2;
  const ask = async (method: string, params: Record<string, unknown>): Promise<string> =>
    JSON.stringify(
      await gateway.handle(session, { kind: "request", request: { id: next++, method, params } }),
    );
  return { gateway, ask };
}

Deno.test("the held command is absent from the registry while its plugin's other commands are there", async () => {
  await withCore({}, async (core) => {
    assert(core.commands.get("board.connector.reverse") !== undefined, "the plugin is on");
    assertEquals(core.commands.get(HELD), undefined);
    const { plugins } = await core.snapshot();
    assert(plugins?.features?.unreleased.includes(FEATURE));
    assertEquals(plugins?.enabled["connectors"], true);
  });
});

Deno.test("an agent is offered no tool for it, and calling it by its tool or in a batch is refused honestly", async () => {
  await withCore({}, async (core) => {
    const { gateway, ask } = agentOn(core);
    const listed = await ask("tools/list", {});
    assertFalse(listed.includes('"board_block_connect_near"'));
    assert(listed.includes('"board_connector_reverse"'));
    const called = await ask("tools/call", {
      name: "board_block_connect_near",
      arguments: { board: BOARD },
    });
    assertStringIncludes(called, "held back until a later release (feature.unreleased)");
    const batch = await ask("tools/call", {
      name: "board_batch",
      arguments: { board: BOARD, commands: [{ command: HELD, input: {} }] },
    });
    assertStringIncludes(batch, "held back until a later release (feature.unreleased)");
    // A typo is still told as a typo.
    assertStringIncludes(
      await ask("tools/call", { name: "board_fly", arguments: {} }),
      "unknown tool",
    );
    await gateway.closeAll();
  });
});

Deno.test("the person's page is refused with feature.unreleased, by the catalog's words", async () => {
  await withCore({}, async (core) => {
    const error = await assertRejects(() => core.runCommand(HELD, {}));
    assert(isNotoriousError(error, "feature.unreleased"), String(error));
    assertEquals(error.severity, "refusal");
    assertEquals(error.messageKey, "error.feature.unreleased");
    // A name that is no command is still not found, never held.
    const missing = await assertRejects(() => core.runCommand("board.fly", {}));
    assertFalse(isNotoriousError(missing, "feature.unreleased"));
  });
});

Deno.test("adversarial: a stored choice, the environment value and app.plugin.set naming the feature open nothing", async () => {
  const state = new MemoryAppState();
  await state.setSetting(PLUGINS_SETTING, JSON.stringify({ [FEATURE]: true, connectors: true }));
  await withCore({ plugins: `connectors ${FEATURE} +${FEATURE} all` }, async (core) => {
    assertEquals(core.commands.get(HELD), undefined);
    for (const name of [FEATURE, "connectNear", ...PROTOTYPE_WORDS]) {
      await assertRejects(() => core.runCommand("app.plugin.set", { name, value: "on" }));
    }
    assertEquals(core.commands.get(HELD), undefined);
    assert((await core.snapshot()).plugins?.features?.unreleased.includes(FEATURE));
  }, state);
});

Deno.test("a shipped build's start that sets the switch without a development run opens nothing", async () => {
  await withCore({ unreleasedPlugins: false }, (core) => {
    assertEquals(core.commands.get(HELD), undefined);
    return Promise.resolve();
  });
});

Deno.test("the developer switch opens it: registered and offered while its plugin is on", async () => {
  await withCore({ unreleasedPlugins: true }, async (core) => {
    assert(core.commands.get(HELD) !== undefined);
    assertEquals((await core.snapshot()).plugins?.features?.unreleased, []);
    const { gateway, ask } = agentOn(core);
    assert((await ask("tools/list", {})).includes('"board_block_connect_near"'));
    await gateway.closeAll();
  });
});
