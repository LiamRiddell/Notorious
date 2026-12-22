/**
 * @module
 * A plugin held back until its own release (ADR-0403): the table marks it, and a host without the
 * developer switch keeps it off whatever the device's choice, the environment value or a build's
 * defaults say, refuses to set it, never pins it and names it in the snapshot. With the switch it
 * is switched as any other plugin is. The page's host holds back only what the core's snapshot
 * names, and only plugins the table marks unreleased.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  isUnreleased,
  PLUGIN_AVAILABILITIES,
  type PluginChange,
  PluginHost,
  PLUGINS,
  readEnvironmentOverrides,
  readStoredOverrides,
} from "../module.ts";

/**
 * A plugin this build holds back, the test case for the rules every held plugin keeps.
 */
const HELD = "stamps";

/**
 * Every plugin the public alpha holds back, in the table's order: the owner's choice for 0.33.0
 * (docs/releases.md, "The public alpha's contents").
 */
const ALPHA_HELD = ["stamps", "tables", "diagrams", "layers", "tags", "voting", "sync"];

/**
 * A plugin the public alpha ships, for the tests that show a released plugin is untouched.
 */
const RELEASED = "stickies";

Deno.test("the table marks the owner's held plugins unreleased, and every core plugin and encryption released", () => {
  assertEquals(
    PLUGINS.filter((plugin) => plugin.availability === "unreleased").map((one) => one.id),
    ALPHA_HELD,
  );
  for (const plugin of PLUGINS) {
    assert(PLUGIN_AVAILABILITIES.includes(plugin.availability), plugin.id);
    if (plugin.core) assertEquals(plugin.availability, "released", plugin.id);
  }
  // Encryption is never weakened (ADR-0362): it stays released, so an encrypted vault can always
  // turn it on.
  assertEquals(PLUGINS.find((plugin) => plugin.id === "encryption")?.availability, "released");
  for (const id of ALPHA_HELD) assert(isUnreleased(id), id);
  assertFalse(isUnreleased(RELEASED));
  // Presentations need frames and sub boards need links, and all four ship.
  for (const id of ["frames", "presentations", "links", "subBoards"]) {
    assertFalse(isUnreleased(id), id);
  }
});

Deno.test("hostile: only a plugin's own id is unreleased, never a look-alike, a prototype word or a value", () => {
  const lookAlike = `st${String.fromCodePoint(0x430)}mps`;
  for (const odd of [...PROTOTYPE_WORDS, ...VALUE_EDGES, lookAlike, "Stamps", "stamps ", "stamp"]) {
    assertFalse(isUnreleased(odd), typeof odd === "string" ? odd : typeof odd);
  }
});

Deno.test("without the switch a choice, the environment value and every-plugin-on leave it off", () => {
  const stored = readStoredOverrides(JSON.stringify({ [HELD]: true })).overrides;
  for (const environment of ["stamps", "+stamps", "all", "defaults stamps"]) {
    const host = new PluginHost({
      stored,
      environment: readEnvironmentOverrides(environment).overrides,
      everyPluginOn: true,
    });
    assertFalse(host.isEnabled(HELD), environment);
    assertFalse(host.isKindEnabled("stamp"), environment);
    assertFalse(host.isPinned(HELD), "an environment value does not pin a held plugin");
    assert(host.isHeld(HELD));
    assertEquals(host.snapshot().unreleased, ALPHA_HELD);
    assertFalse(host.snapshot().pinned.includes(HELD));
    assertEquals(host.snapshot().enabled[HELD], false);
  }
  const all = new PluginHost({ environment: readEnvironmentOverrides("all").overrides });
  assert(all.isEnabled(RELEASED), "every released plugin still follows the environment");
  for (const id of ALPHA_HELD) assertFalse(all.isEnabled(id), id);
});

Deno.test("without the switch set refuses it, and its code never runs", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const runs: string[] = [];
  host.contribute(HELD, { enable: () => void runs.push("on"), disable: () => {} });
  for (const value of [true, false, null]) assertFalse(host.set(HELD, value), String(value));
  assertEquals(host.stored.size, 0, "no choice is kept");
  assertEquals(runs, [], "the plugin's commands, keys and views are never registered");
  assert(host.set(RELEASED, false), "a released plugin is set as before");
});

Deno.test("the developer switch opens it: switched, pinned and run as any other plugin", () => {
  const host = new PluginHost({ openUnreleased: true });
  assertFalse(host.isEnabled(HELD), "off by default, as every optional plugin is");
  const runs: string[] = [];
  host.contribute(HELD, {
    enable: () => void runs.push("on"),
    disable: () => void runs.push("off"),
  });
  assert(host.set(HELD, true));
  assert(host.isEnabled(HELD) && host.isKindEnabled("stamp"));
  assertEquals(host.snapshot().unreleased, []);
  assert(host.set(HELD, false));
  assertEquals(runs, ["on", "off"]);
  const pinned = new PluginHost({
    openUnreleased: true,
    environment: readEnvironmentOverrides(HELD).overrides,
  });
  assert(pinned.isEnabled(HELD) && pinned.isPinned(HELD));
  assert(new PluginHost({ openUnreleased: true, everyPluginOn: true }).isEnabled(HELD));
});

Deno.test("a host with the switch takes the held plugins the core names, and tells its listeners", () => {
  const host = new PluginHost({
    stored: new Map([[HELD, true], [RELEASED, true]]),
    openUnreleased: true,
  });
  const heard: PluginChange[] = [];
  host.onChange((change) => void heard.push(change));
  host.replaceHeld([HELD]);
  assertFalse(host.isEnabled(HELD));
  assertEquals(heard, [{ changed: [HELD] }]);
  host.replaceHeld([HELD]);
  assertEquals(heard.length, 1, "the same list changes nothing");
  host.replaceHeld([]);
  assert(host.isEnabled(HELD), "the core opened it again");
});

Deno.test("a held plugin that was already off still moves the version, so a placeholder redraws", () => {
  const host = new PluginHost({ openUnreleased: true });
  const before = host.version;
  const heard: PluginChange[] = [];
  host.onChange((change) => void heard.push(change));
  host.replaceHeld([HELD]);
  assert(host.version > before);
  assertEquals(heard, [{ changed: [HELD] }]);
  assert(host.isHeld(HELD));
});

Deno.test("hostile: the core's list cannot hold back a released plugin, a core plugin or a prototype word", () => {
  const host = new PluginHost({ stored: new Map([[RELEASED, true]]), openUnreleased: true });
  const lookAlike = `st${String.fromCodePoint(0x430)}mps`;
  host.replaceHeld([RELEASED, "notes", "encryption", lookAlike, ...PROTOTYPE_WORDS]);
  assert(host.isEnabled(RELEASED));
  assert(host.isEnabled("notes"));
  assertEquals(host.snapshot().unreleased, []);
});

Deno.test("required still wins over a held plugin, so a plugin an open vault needs is never cut off", () => {
  // No required plugin is unreleased today (the table test above); the order is fixed all the same.
  const host = new PluginHost();
  host.replaceRequired([HELD]);
  assert(host.isEnabled(HELD));
  host.replaceRequired([]);
  assertFalse(host.isEnabled(HELD));
});
