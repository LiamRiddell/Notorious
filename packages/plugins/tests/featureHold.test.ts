/**
 * @module
 * A feature held back inside a plugin that ships (ADR-0421): the table is well formed, a host
 * without the developer switch keeps every held feature off whatever its plugin, a choice or the
 * environment value say, names it in the snapshot and never runs its code; with the switch it
 * follows its plugin. The page's host holds only what the core names, and only real held
 * features: a prototype name, a look-alike or an oversized id holds and opens nothing.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  FEATURE_CHOICE_KINDS,
  FEATURE_ID_PATTERN,
  featureOf,
  featureOfCommand,
  FEATURES,
  isFeatureUnreleased,
  type PluginChange,
  PluginHost,
  pluginOf,
  pluginOfCommand,
  PLUGINS,
  readEnvironmentOverrides,
  readStoredOverrides,
} from "../module.ts";

/**
 * The feature this change holds back, the first case the cut back list grows from.
 */
const HELD = "connectors.connectNear";

/**
 * Every feature the connectors hold, in the table's order.
 */
const CONNECTORS_FEATURES = FEATURES.filter((feature) => feature.plugin === "connectors")
  .map((feature) => feature.id);

/**
 * Its command.
 */
const COMMAND = "board.block.connect_near";

Deno.test("every feature row is well formed: its id, its plugin, its commands and its choices", () => {
  assert(FEATURES.length > 0);
  const commands = new Set<string>();
  const choices = new Set<string>();
  for (const feature of FEATURES) {
    assert(FEATURE_ID_PATTERN.test(feature.id), feature.id);
    assert(feature.id.startsWith(`${feature.plugin}.`), `${feature.id} starts with its plugin`);
    const plugin = pluginOf(feature.plugin);
    assert(plugin !== undefined && plugin.availability === "released", feature.id);
    assert(plugin.features.includes(feature.id), "the plugin's manifest names it");
    assertEquals(feature.release, "unreleased");
    assert(/^(\d+\.\d+\.\d+|later)$/.test(feature.returnsIn), feature.returnsIn);
    for (const name of feature.commands) {
      // A core plugin's command has no owner in the plugin table; any other is its plugin's.
      assertEquals(pluginOfCommand(name), plugin.core ? undefined : plugin.id, name);
      assertFalse(commands.has(name), `${name} belongs to one feature`);
      commands.add(name);
    }
    for (const choice of feature.choices) {
      const kind = choice.slice(0, choice.indexOf(":"));
      assert(FEATURE_CHOICE_KINDS.some((known) => known === kind), choice);
      assertFalse(choices.has(choice), `${choice} belongs to one feature`);
      choices.add(choice);
    }
  }
  // Encryption is never weakened (ADR-0362): nothing inside it is held.
  assertEquals(PLUGINS.find((plugin) => plugin.id === "encryption")?.features, []);
});

Deno.test("the table is frozen, so code that reaches it cannot unhold a feature", () => {
  const feature = featureOf(HELD);
  assert(feature !== undefined);
  assert(
    Object.isFrozen(FEATURES) && Object.isFrozen(feature) && Object.isFrozen(feature.commands),
  );
  assertThrows(() => Reflect.set(feature, "release", "released") || assert(false));
  assertEquals(featureOf(HELD)?.release, "unreleased");
});

Deno.test("hostile: only a feature's own id finds it, never a look-alike, a prototype word or a value", () => {
  const lookAlike = `c${String.fromCodePoint(0x43e)}nnectors.connectNear`;
  const odd = [
    ...PROTOTYPE_WORDS,
    ...VALUE_EDGES,
    lookAlike,
    "Connectors.connectNear",
    `${HELD} `,
    "connectors",
    "x".repeat(100_000),
  ];
  for (const id of odd) {
    assertEquals(featureOf(id), undefined, typeof id === "string" ? id.slice(0, 40) : typeof id);
    assertFalse(isFeatureUnreleased(id));
  }
  assertEquals(featureOfCommand(COMMAND)?.id, HELD);
  assertEquals(featureOfCommand(COMMAND.replaceAll(".", "_"))?.id, HELD, "by its tool's name");
  for (const name of PROTOTYPE_WORDS) assertEquals(featureOfCommand(name), undefined);
});

Deno.test("without the switch a held feature is off whatever its plugin, a choice or the environment say", () => {
  const stored = readStoredOverrides(JSON.stringify({ connectors: true, [HELD]: true })).overrides;
  for (const environment of ["connectors", "all", HELD, `+${HELD}`]) {
    const host = new PluginHost({
      stored,
      environment: readEnvironmentOverrides(environment).overrides,
      everyPluginOn: true,
    });
    assert(host.isEnabled("connectors"), "the plugin itself ships and is on");
    assertFalse(host.isFeatureOn(HELD), environment);
    assert(host.isFeatureHeld(HELD));
    assertFalse(host.isCommandFeatureOn(COMMAND));
    assertEquals(host.heldFeatureOfCommand(COMMAND)?.id, HELD);
    assertEquals(host.heldFeatureOfCommand("board.connector.add"), undefined);
    assert(host.isCommandFeatureOn("board.connector.add"), "a command no feature owns");
    assertEquals(host.snapshot().features.unreleased, FEATURES.map((feature) => feature.id));
  }
});

Deno.test("without the switch a held feature's code never runs, however its plugin is switched", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const runs: string[] = [];
  host.contributeFeature(HELD, { enable: () => void runs.push("on"), disable: () => {} });
  assert(host.set("connectors", false));
  assert(host.set("connectors", true));
  assertEquals(runs, [], "its commands, keys and tools are never registered");
});

Deno.test("the developer switch opens it: it follows its plugin on and off, after it and before it", () => {
  // Connectors ship on by default (ADR-0424); this device turned them off to start.
  const host = new PluginHost({ openUnreleased: true, stored: new Map([["connectors", false]]) });
  const runs: string[] = [];
  host.contribute("connectors", {
    enable: () => void runs.push("plugin on"),
    disable: () => void runs.push("plugin off"),
  });
  host.contributeFeature(HELD, {
    enable: () => void runs.push("feature on"),
    disable: () => void runs.push("feature off"),
  });
  assertFalse(host.isFeatureOn(HELD), "off while its plugin is off");
  const heard: PluginChange[] = [];
  host.onChange((change) => void heard.push(change));
  assert(host.set("connectors", true));
  assert(host.isFeatureOn(HELD) && host.isCommandFeatureOn(COMMAND));
  assert(host.set("connectors", false));
  assertEquals(runs, ["plugin on", "feature on", "feature off", "plugin off"]);
  assertEquals(heard, [
    { changed: ["connectors"], features: CONNECTORS_FEATURES },
    { changed: ["connectors"], features: CONNECTORS_FEATURES },
  ]);
  assertEquals(host.snapshot().features.unreleased, []);
});

Deno.test("a withdrawn feature contribution stops, and an id that is no feature joins nothing", () => {
  const host = new PluginHost({ openUnreleased: true, everyPluginOn: true });
  const runs: string[] = [];
  const withdraw = host.contributeFeature(HELD, {
    enable: () => void runs.push("on"),
    disable: () => void runs.push("off"),
  });
  withdraw();
  assertEquals(runs, ["on", "off"]);
  for (const id of [...PROTOTYPE_WORDS, "connectors.flyAway"]) {
    host.contributeFeature(id, { enable: () => void runs.push(id), disable: () => {} })();
  }
  assertEquals(runs, ["on", "off"]);
});

Deno.test("a page host takes the held features the core names, and tells its listeners", () => {
  const host = new PluginHost({ openUnreleased: true, everyPluginOn: true });
  const heard: PluginChange[] = [];
  host.onChange((change) => void heard.push(change));
  host.replaceHeldFeatures([HELD]);
  assertFalse(host.isFeatureOn(HELD));
  assertEquals(heard, [{ changed: [], features: [HELD] }]);
  host.replaceHeldFeatures([HELD]);
  assertEquals(heard.length, 1, "the same list changes nothing");
  host.replaceHeldFeatures([]);
  assert(host.isFeatureOn(HELD), "the core opened it again");
});

Deno.test("a held feature whose plugin is off still moves the version, so its rows redraw", () => {
  const host = new PluginHost({ openUnreleased: true });
  const before = host.version;
  host.replaceHeldFeatures([HELD]);
  assert(host.version > before);
  assert(host.isFeatureHeld(HELD));
});

Deno.test("hostile: a crafted list holds back nothing that is no held feature", () => {
  const host = new PluginHost({ openUnreleased: true, everyPluginOn: true });
  const lookAlike = `connectors.connectNea${String.fromCodePoint(0x433)}`;
  host.replaceHeldFeatures([
    "connectors",
    "stamps",
    lookAlike,
    "x".repeat(10_000),
    ...PROTOTYPE_WORDS,
  ]);
  assertEquals(host.snapshot().features.unreleased, []);
  assert(host.isFeatureOn(HELD));
  assert(host.isEnabled("connectors"));
});

Deno.test("a choice no feature names is always on, and a feature's own choice follows it", () => {
  const host = new PluginHost();
  for (const choice of ["outline:rectangle", "row:copy", ...PROTOTYPE_WORDS, ""]) {
    assert(host.isChoiceOn(choice), choice);
  }
  for (const feature of FEATURES) {
    for (const choice of feature.choices) assertFalse(host.isChoiceOn(choice), choice);
  }
});
