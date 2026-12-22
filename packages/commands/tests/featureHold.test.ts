/**
 * @module
 * The registry and a feature held back inside a plugin that ships (ADR-0421): a held feature's
 * command is never registered, whatever its plugin says, so it has no tool, no key and no palette
 * row; `held` and `absentCommand` say it is held back, by its name and by its tool's name; and a
 * plugin's `refuses` check turns away a held choice inside a command that stays. With the
 * developer switch the command follows its plugin. Hostile: prototype names, look-alikes and
 * names that are not text.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { featureOfCommand, PluginHost } from "@notorious/plugins";
import {
  absentCommand,
  type Command,
  type CommandPlugin,
  createPluginRegistry,
  joinPluginCommands,
  object,
} from "../module.ts";

/**
 * The held feature's command.
 */
const HELD = "board.block.connect_near";

/**
 * An edit of the connectors plugin by `name` that plans nothing, standing in for the plugin
 * package's own.
 */
function edit(name: string): Command {
  return {
    kind: "edit",
    name,
    title: name,
    description: name,
    effect: "write",
    input: object({}),
    plan: () => [],
  };
}

/**
 * The connectors plugin as its package hands its commands in, with the held one among them.
 */
const CONNECTORS: CommandPlugin = Object.freeze({
  plugin: "connectors",
  commands: [edit(HELD), edit("board.connector.reverse")],
});

/**
 * A registry following `host` with the stand-in connectors joined.
 */
function registryOn(host: PluginHost) {
  return createPluginRegistry(host, [CONNECTORS]);
}

Deno.test("the held command is a feature's, and its plugin's other commands are not", () => {
  assertEquals(featureOfCommand(HELD)?.plugin, "connectors");
  assertEquals(featureOfCommand("board.connector.reverse"), undefined);
});

Deno.test("without the switch a held command is never registered, with its plugin on or off", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const registry = registryOn(host);
  assert(registry.get("board.connector.reverse") !== undefined, "its plugin is on");
  assertEquals(registry.get(HELD), undefined);
  assertEquals(registry.fromTool(HELD.replaceAll(".", "_")), undefined, "no MCP tool");
  assertEquals(registry.tools().filter((tool) => tool.name.includes("connect_near")), []);
  assertEquals(registry.bindings().filter((one) => one.command === HELD), [], "no key");
  host.set("connectors", false);
  host.set("connectors", true);
  assertEquals(registry.get(HELD), undefined, "switching the plugin does not bring it");
});

Deno.test("held and absentCommand tell the truth by the command's name and by its tool's name", () => {
  const registry = registryOn(new PluginHost({ everyPluginOn: true }));
  for (const name of [HELD, HELD.replaceAll(".", "_")]) {
    const held = registry.held(name);
    assert(held !== null, name);
    assertStringIncludes(held, "held back until a later release (feature.unreleased)");
    assertEquals(absentCommand(registry, name), held);
  }
  assertEquals(registry.held("board.connector.reverse"), null, "registered");
  assertEquals(absentCommand(registry, "board.fly"), "no command named board.fly");
});

Deno.test("hostile: a prototype word, a look-alike or a value is never held, only absent", () => {
  const registry = registryOn(new PluginHost({ everyPluginOn: true }));
  const lookAlike = `board.block.connect_ne${String.fromCodePoint(0x430)}r`;
  for (
    const name of [...PROTOTYPE_WORDS, ...VALUE_EDGES, lookAlike, `${HELD} `, "x".repeat(10_000)]
  ) {
    assertEquals(registry.held(name), null, typeof name === "string" ? name.slice(0, 40) : "value");
    assert(absentCommand(registry, name).length <= 81, "the name is cut");
  }
});

Deno.test("the developer switch opens it: the command follows its plugin on and off", () => {
  // Connectors ship on by default (ADR-0424); this device turned them off to start.
  const host = new PluginHost({ openUnreleased: true, stored: new Map([["connectors", false]]) });
  const registry = registryOn(host);
  let told = 0;
  registry.onChange(() => void (told += 1));
  assertEquals(registry.get(HELD), undefined, "off while its plugin is off");
  host.set("connectors", true);
  assert(registry.get(HELD) !== undefined && registry.fromTool("board_block_connect_near"));
  assertEquals(registry.held(HELD), null);
  host.set("connectors", false);
  assertEquals(registry.get(HELD), undefined);
  assert(told >= 2, "the tool lists heard each change");
});

Deno.test("a page host held by the core's snapshot takes the command out, and puts it back", () => {
  const host = new PluginHost({ openUnreleased: true, everyPluginOn: true });
  const registry = registryOn(host);
  assert(registry.get(HELD) !== undefined);
  host.replaceHeldFeatures(["connectors.connectNear"]);
  assertEquals(registry.get(HELD), undefined);
  host.replaceHeldFeatures([]);
  assert(registry.get(HELD) !== undefined);
});

Deno.test("joined commands follow the hold too, as the page composes them", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const registry = createPluginRegistry(host);
  const withdraw = joinPluginCommands(host, registry, [CONNECTORS]);
  assertEquals(registry.get(HELD), undefined);
  assert(registry.get("board.connector.reverse") !== undefined);
  withdraw();
  assertEquals(registry.get("board.connector.reverse"), undefined);
});

Deno.test("a plugin's refuses check turns away a held choice inside a command that stays", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const checked: string[] = [];
  const shapes: CommandPlugin = {
    plugin: "shapes",
    commands: [],
    refuses: (on, name, input) => {
      checked.push(name);
      const shape = Object.getOwnPropertyDescriptor(input, "shape")?.value;
      return shape === "cylinder" && !on.isFeatureOn("shapes.none")
        ? "the cylinder is held back until a later release (feature.unreleased)"
        : null;
    },
  };
  const registry = createPluginRegistry(host, [shapes]);
  assertEquals(registry.refusal("board.block.move", { shape: "rectangle" }), null);
  assertStringIncludes(
    registry.refusal("board.block.move", { shape: "cylinder" }) ?? "",
    "feature.unreleased",
  );
  // A command that is not an edit is never checked.
  assertEquals(registry.refusal("app.plugin.set", { shape: "cylinder" }), null);
  assertEquals(checked, ["board.block.move", "board.block.move"]);
});
