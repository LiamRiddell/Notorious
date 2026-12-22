/**
 * @module
 * The registry that follows the plugins (ADR-0357): every command has one owner or is the core's, a
 * build with every optional plugin off registers only the core's commands, turning a plugin on or off
 * adds or removes exactly its commands (and with them their tools, keys and palette rows) at run time
 * and tells the listeners, and an edit naming a block of a kind whose plugin is off is refused by
 * name. Hostile: prototype names, getters and oversized fragments.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  commandsOf,
  featureOfCommand,
  isFeatureUnreleased,
  kindsOf,
  PLUGIN_IDS,
  PluginHost,
  type PluginId,
  pluginOfCommand,
  pluginOfKind,
  PLUGINS,
} from "@notorious/plugins";
import { BLOCK_KINDS } from "@notorious/model/blocks";
import {
  type CommandPlugin,
  createPluginRegistry,
  createRegistry,
  joinPluginCommands,
  object,
  toolName,
} from "../module.ts";

/**
 * Every optional plugin turned off by the device's choice: the public alpha starts with the plugins
 * it ships on (ADR-0424), so a test of switching one on starts from here.
 */
const ALL_OFF: ReadonlyMap<PluginId, boolean> = new Map(
  PLUGINS.filter((plugin) => !plugin.core).map((plugin): [PluginId, boolean] => [plugin.id, false]),
);

const ALL = createRegistry().list();
const NAMES = ALL.map((command) => command.name);

Deno.test("every command has one owner or is the core's, and no pattern names nothing", () => {
  // A plugin with a package of its own declares its commands there; the composition's test
  // (apps/desktop/plugins/tests/composition.test.ts) proves its patterns name what it hands in.
  for (const plugin of PLUGINS.filter((one) => one.codePackage === null)) {
    for (const name of commandsOf(plugin.id).names) {
      assert(NAMES.includes(name), `${plugin.id}: ${name}`);
    }
    for (const prefix of commandsOf(plugin.id).prefixes) {
      assert(
        NAMES.some((name) => name.startsWith(prefix)),
        `${plugin.id}: ${prefix} names nothing`,
      );
    }
  }
  for (const name of NAMES) {
    const claims = PLUGINS.filter((plugin) =>
      commandsOf(plugin.id).names.includes(name) ||
      commandsOf(plugin.id).prefixes.some((prefix) => name.startsWith(prefix))
    );
    assert(
      claims.length <= 1,
      `${name} is claimed by ${claims.map((plugin) => plugin.id).join(", ")}`,
    );
    assertEquals(pluginOfCommand(name), claims[0]?.id, name);
  }
});

Deno.test("a core plugin owns no command, and every kind has an owner or is a basic", () => {
  for (const plugin of PLUGINS.filter((one) => one.core)) {
    assertEquals(commandsOf(plugin.id), { names: [], prefixes: [] }, plugin.id);
  }
  for (const plugin of PLUGINS) {
    for (const kind of kindsOf(plugin.id)) {
      assert(BLOCK_KINDS.some((known) => known === kind), kind);
    }
  }
  assertEquals(pluginOfKind("note"), "notes");
  assertEquals(pluginOfKind("table"), "tables");
});

Deno.test("with every optional plugin off only the core's commands are registered", () => {
  const registry = createPluginRegistry(new PluginHost({ stored: ALL_OFF }));
  // A core command a held feature owns is absent too (ADR-0421): the pen's Pressure switch, for one.
  const expected = NAMES.filter((name) =>
    pluginOfCommand(name) === undefined && !isFeatureUnreleased(featureOfCommand(name)?.id)
  );
  assertEquals(registry.list().map((command) => command.name), expected);
  assertEquals(registry.tools().length, expected.length);
  // What a default build must not offer, by name.
  for (
    const hidden of [
      "app.pen.pressure.set",
      "board.table.add",
      "board.sticky.add_next",
      "board.comment.add",
      "app.timer.start",
      "board.vote.start",
      "app.storage.add",
      "app.provider.add",
      "board.frame.wrap",
    ]
  ) {
    assertEquals(registry.get(hidden), undefined, hidden);
    assertEquals(registry.fromTool(toolName(hidden)), undefined, hidden);
  }
  for (
    const kept of [
      "board.block.add",
      "board.block.move",
      "board.history.undo",
      "app.plugin.set",
      "board.find",
      "app.board.export",
    ]
  ) {
    assert(registry.get(kept) !== undefined, kept);
  }
});

Deno.test("with every plugin on the registry is the whole one", () => {
  // The developer switch opens the plugins and features the public alpha holds back (ADR-0403).
  const host = new PluginHost({
    environment: new Map(PLUGIN_IDS.map((id) => [id, true])),
    openUnreleased: true,
  });
  const registry = createPluginRegistry(host);
  assertEquals(registry.list().map((command) => command.name), NAMES);
  assertEquals(registry.bindings().length, createRegistry().bindings().length);
});

Deno.test("turning a plugin on registers exactly its commands, tools and keys, and off takes them out, telling the listeners", () => {
  const host = new PluginHost({ stored: ALL_OFF });
  const registry = createPluginRegistry(host);
  let heard = 0;
  registry.onChange(() => void (heard += 1));
  const owned = NAMES.filter((name) => pluginOfCommand(name) === "connectors");
  assert(owned.length > 0);
  const keysBefore = registry.bindings().length;
  host.set("connectors", true);
  assertEquals(heard, 1, "one change heard for the plugin");
  for (const name of owned) {
    assert(registry.get(name) !== undefined, name);
    assert(registry.fromTool(toolName(name)) !== undefined, name);
  }
  assert(registry.tools().some((tool) => tool.name === toolName(owned[0] ?? "")));
  host.set("connectors", false);
  assertEquals(heard, 2);
  for (const name of owned) assertEquals(registry.get(name), undefined, name);
  assertEquals(registry.bindings().length, keysBefore, "its keys went with it");
  host.set("connectors", false);
  assertEquals(heard, 2, "nothing changed, nothing heard");
});

/**
 * A plugin package's commands, as one hands them in (ADR-0364): one view command under the timers
 * plugin's prefix, and one that names the voting plugin's prefix by mistake.
 */
const HANDED_IN: CommandPlugin = {
  plugin: "timers",
  commands: [{
    kind: "view",
    name: "app.timer.test_only",
    title: "A test command",
    description: "Stands in for a plugin package's command.",
    effect: "write",
    input: object({}),
  }],
};

Deno.test("a plugin package's commands join the registry and follow their plugin's switch", () => {
  const host = new PluginHost({ stored: ALL_OFF });
  const registry = createPluginRegistry(host, [HANDED_IN]);
  assertEquals(registry.get("app.timer.test_only"), undefined, "off in a default build");
  // The timers need presence on (#1908).
  host.set("presence", true);
  host.set("timers", true);
  assert(registry.get("app.timer.test_only") !== undefined);
  assert(registry.fromTool("app_timer_test_only") !== undefined, "an agent sees its tool");
  host.set("timers", false);
  assertEquals(registry.get("app.timer.test_only"), undefined);
  assert(createRegistry([HANDED_IN]).get("app.timer.test_only") !== undefined, "the whole list");
  assertEquals(createRegistry().get("app.timer.test_only"), undefined);
});

Deno.test("commands joined to a registry later follow the host, and withdrawing takes them out", () => {
  const host = new PluginHost({ stored: new Map([["presence", true], ["timers", true]]) });
  const registry = createPluginRegistry(host);
  const withdraw = joinPluginCommands(host, registry, [HANDED_IN]);
  assert(registry.get("app.timer.test_only") !== undefined, "on, it joins at once");
  host.set("timers", false);
  assertEquals(registry.get("app.timer.test_only"), undefined);
  host.set("timers", true);
  withdraw();
  assertEquals(registry.get("app.timer.test_only"), undefined);
  host.set("timers", false);
  host.set("timers", true);
  assertEquals(registry.get("app.timer.test_only"), undefined, "a withdrawn command never returns");
});

Deno.test("the same plugin's commands joined twice leave the plugin off and say why, and nothing else breaks", () => {
  const failed: string[] = [];
  const host = new PluginHost({ stored: ALL_OFF, failed: (id) => void failed.push(id) });
  const registry = createPluginRegistry(host, [HANDED_IN]);
  joinPluginCommands(host, registry, [HANDED_IN]);
  host.set("presence", true);
  host.set("timers", true);
  assert(failed.includes("timers"), "registered twice is the plugin's failure");
  assert(registry.get("board.block.add") !== undefined, "the core's commands stay");
  host.set("connectors", true);
  assert(registry.get("board.connector.add") !== undefined, "another plugin still works");
});

Deno.test("a plugin flipped while its command is being looked up leaves a consistent registry", () => {
  const host = new PluginHost({ stored: new Map([["connectors", true]]) });
  const registry = createPluginRegistry(host);
  const command = registry.get("board.connector.add");
  assert(command !== undefined);
  host.set("connectors", false);
  assertEquals(registry.get("board.connector.add"), undefined);
  assertEquals(command.name, "board.connector.add", "what was already read stays readable");
  host.set("connectors", true);
  assert(registry.get("board.connector.add") !== undefined);
});

/**
 * The presentations plugin's commands as its package hands them in: one view command under its
 * prefix, standing in for the package, which the core's tests never import.
 */
const PRESENTING: CommandPlugin = {
  plugin: "presentations",
  commands: [{
    kind: "view",
    name: "app.present.test_only",
    title: "A test command",
    description: "Stands in for the presentations plugin's command.",
    effect: "write",
    input: object({}),
  }],
};

Deno.test("a plugin that needs another registers nothing while the other is off", () => {
  const host = new PluginHost({ stored: new Map([...ALL_OFF, ["presentations", true]]) });
  const registry = createPluginRegistry(host, [PRESENTING]);
  assertEquals(registry.get("app.present.test_only"), undefined);
  host.set("frames", true);
  assert(registry.get("app.present.test_only") !== undefined);
});

Deno.test("an edit that makes or pastes a block of a kind whose plugin is off is refused by name", () => {
  // The developer switch, so the tables, held back from the public alpha, can be turned on.
  const host = new PluginHost({ openUnreleased: true, stored: ALL_OFF });
  const registry = createPluginRegistry(host);
  const add = (kind: string) => ({ id: "t1", kind, x: 0, y: 0, w: 100, h: 100 });
  assertEquals(registry.refusal("board.block.add", add("note")), null);
  assertEquals(registry.refusal("board.block.add", add("textBlock")), null);
  const refused = registry.refusal("board.block.add", add("table"));
  assert(refused !== null && refused.includes("tables"), String(refused));
  assert(registry.refusal("board.block.convert", { ids: ["a"], kind: "sticky" }) !== null);
  const fragment = { blocks: [{ kind: "note" }, { kind: "shape" }] };
  assert(registry.refusal("board.blocks.paste", { fragment }) !== null);
  assertEquals(
    registry.refusal("board.blocks.paste", { fragment: { blocks: [{ kind: "note" }] } }),
    null,
  );
  host.set("tables", true);
  assertEquals(registry.refusal("board.block.add", add("table")), null, "on, it is allowed");
});

Deno.test("refusal only judges edit commands, and a hostile input is judged, never thrown on", () => {
  const registry = createPluginRegistry(new PluginHost({ stored: ALL_OFF }));
  assertEquals(registry.refusal("board.selection.filter", { kind: "table" }), null);
  assertEquals(registry.refusal("app.tool.set", { kind: "table" }), null);
  for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, ...VALUE_EDGES]) {
    assertEquals(registry.refusal(name, { kind: "table" }), null);
  }
  const hostile = [
    ...VALUE_EDGES,
    ...PROTOTYPE_WORDS.map((word) => ({ kind: word })),
    {
      get kind() {
        throw new TypeError("a getter");
      },
    },
    { fragment: { blocks: "not a list" } },
    { fragment: { blocks: [null, 7, "x", { kind: 7 }, { kind: "note" }] } },
    { fragment: { blocks: Array.from({ length: 20_000 }, () => ({ kind: "note" })) } },
    JSON.parse('{"__proto__":{"kind":"table"}}'),
  ];
  for (const input of hostile) assertEquals(registry.refusal("board.block.add", input), null);
  // A hidden kind past the fragment's own limit is not looked for: the board refuses the paste.
  const late = Array.from(
    { length: 5_001 },
    (_, at) => ({ kind: at === 5_000 ? "table" : "note" }),
  );
  assertEquals(registry.refusal("board.blocks.paste", { fragment: { blocks: late } }), null);
});

Deno.test("the command that turns a plugin on is always there, and registering twice is refused as before", () => {
  const host = new PluginHost({ environment: new Map([["tables", false]]) });
  const registry = createPluginRegistry(host);
  assert(registry.get("app.plugin.set") !== undefined);
  assertEquals(registry.get("board.table.add"), undefined);
});

Deno.test("featureIsOn follows the host's held features, and a plain registry holds every one (#1895)", () => {
  const held = createPluginRegistry(new PluginHost({ everyPluginOn: true }));
  const open = createPluginRegistry(new PluginHost({ everyPluginOn: true, openUnreleased: true }));
  assertEquals(held.featureIsOn("shapes.libraryOutlines"), false);
  assertEquals(open.featureIsOn("shapes.libraryOutlines"), true);
  // A feature of a plugin turned off is off.
  const off = createPluginRegistry(new PluginHost({ stored: ALL_OFF, openUnreleased: true }));
  assertEquals(off.featureIsOn("shapes.libraryOutlines"), false);
  // A registry made with no host knows no feature, so a held choice is never listed by mistake.
  assertEquals(createRegistry().featureIsOn("shapes.libraryOutlines"), false);
  for (const id of [...PROTOTYPE_WORDS, ...TEXT_EDGES, ...VALUE_EDGES]) {
    assertEquals(held.featureIsOn(id), false);
    assertEquals(open.featureIsOn(id), false);
  }
});
