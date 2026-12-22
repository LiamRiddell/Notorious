/**
 * @module
 * The plugin host of one process: defaults, the order the three sources win in, ids that are no
 * plugin, dependencies, a plugin switched while something else reads it, contributions that
 * register and unregister at run time, and code that throws.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { PLUGIN_IDS, PluginHost, pluginOfKind, PLUGINS } from "../module.ts";

const CORE = ["canvas", "notes", "links", "search", "markdownExport", "vault", "agents"];

/**
 * The developer switch (ADR-0403): these tests switch the tables, which the public alpha holds
 * back, as an ordinary plugin, so each host past the first opens the unreleased plugins.
 */
const OPEN = Object.freeze({ openUnreleased: true });

Deno.test("a new build has the core plugins and every released plugin on, and nothing held back (ADR-0424)", () => {
  const host = new PluginHost();
  const shipped = PLUGINS.filter((plugin) => plugin.core || plugin.availability === "released").map(
    (
      plugin,
    ) => plugin.id,
  );
  assert(CORE.every((id) => shipped.some((one) => one === id)));
  assertEquals(PLUGIN_IDS.filter((id) => host.isEnabled(id)), shipped);
  assertEquals(PLUGINS.filter((plugin) => plugin.defaultOn).map((plugin) => plugin.id), shipped);
  for (const plugin of PLUGINS.filter((one) => one.availability === "unreleased")) {
    assert(!host.isEnabled(plugin.id), `${plugin.id} is held back`);
  }
});

Deno.test("the device's choice beats the default, and the environment beats the device", () => {
  const host = new PluginHost({
    ...OPEN,
    stored: new Map([["tables", true]]),
  });
  assert(host.isEnabled("tables"));
  const pinned = new PluginHost({
    ...OPEN,
    stored: new Map([["tables", true]]),
    environment: new Map([["tables", false]]),
  });
  assert(!pinned.isEnabled("tables"));
  assert(pinned.isPinned("tables"));
  assert(!pinned.isPinned("shapes"));
  assertEquals(pinned.snapshot().pinned, ["tables"]);
});

Deno.test("a core plugin is always on, whatever is stored or set", () => {
  const host = new PluginHost({
    ...OPEN,
    stored: new Map([["notes", false]]),
    environment: new Map([["links", false]]),
  });
  assert(host.isEnabled("notes") && host.isEnabled("links"));
  assert(!host.set("notes", false), "a core plugin has no switch");
});

Deno.test("an id that is no plugin is off, whatever it looks like", () => {
  const host = new PluginHost({
    ...OPEN,
    stored: new Map([["tables", true]]),
  });
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "Tables", "tab1es", "tаbles"]) {
    assert(!host.isEnabled(word), `${JSON.stringify(word)} is off`);
    assert(!host.isPinned(word));
    assert(!host.set(word, true), `${JSON.stringify(word)} cannot be set`);
  }
  for (const value of VALUE_EDGES) assert(!host.isEnabled(value));
  assertEquals(host.snapshot().enabled["__proto__"], undefined);
});

Deno.test("a kind belongs to its plugin, and a kind no plugin owns is a basic", () => {
  const host = new PluginHost(OPEN);
  assert(host.isKindEnabled("note"));
  assert(host.isKindEnabled("linkCard"));
  assert(!host.isKindEnabled("table"), "a held plugin starts off, even with the switch open");
  assert(host.isKindEnabled("sticky"), "a released plugin starts on (ADR-0424)");
  assert(!host.isKindEnabled("mermaid"), "diagrams are held back for quality (ADR-0549)");
  assert(host.isKindEnabled("a kind from a later version"), "a kind no plugin owns is a basic");
  assertEquals(pluginOfKind("table"), "tables");
  assertEquals(pluginOfKind("__proto__"), undefined);
  host.set("tables", true);
  assert(host.isKindEnabled("table"));
});

Deno.test("a plugin is off while a plugin it depends on is off", () => {
  const host = new PluginHost({
    ...OPEN,
    stored: new Map([["presentations", true], ["frames", false]]),
  });
  assert(!host.isEnabled("presentations"), "presentations need frames");
  host.set("frames", true);
  assert(host.isEnabled("presentations"));
  host.set("frames", false);
  assert(!host.isEnabled("presentations"), "turning frames off takes presentations with it");
});

Deno.test("set takes a choice, clears it with null and refuses a pinned plugin", () => {
  const host = new PluginHost({
    ...OPEN,
    environment: new Map([["shapes", true]]),
  });
  assert(host.set("tables", true));
  assert(host.isEnabled("tables"));
  assert(host.set("tables", null));
  assert(!host.isEnabled("tables"));
  assert(!host.set("shapes", false), "the environment pins it");
  assert(host.isEnabled("shapes"));
});

Deno.test("listeners hear only real changes, with the plugins that changed, in the table's order", () => {
  const host = new PluginHost(OPEN);
  const heard: string[][] = [];
  const stop = host.onChange((change) => heard.push([...change.changed]));
  host.set("tables", false);
  assertEquals(heard, [], "setting a plugin to the state it has changes nothing");
  host.replaceStored(new Map([["tables", true], ["stickies", false]]));
  assertEquals(heard, [["stickies", "tables"]]);
  const before = host.version;
  host.replaceStored(new Map([["tables", true], ["stickies", false]]));
  assertEquals(host.version, before);
  stop();
  host.set("tables", false);
  assertEquals(heard.length, 1, "a listener that stopped hears nothing");
});

Deno.test("a plugin's code registers when it is switched on and unregisters when it is switched off", () => {
  const host = new PluginHost(OPEN);
  const registered = new Set<string>();
  host.contribute("tables", {
    enable: () => void registered.add("board.table.add"),
    disable: () => void registered.delete("board.table.add"),
  });
  assertEquals([...registered], [], "off, nothing is registered");
  host.set("tables", true);
  assertEquals([...registered], ["board.table.add"]);
  host.set("tables", false);
  assertEquals([...registered], []);
  host.set("tables", true);
  host.set("tables", true);
  assertEquals([...registered], ["board.table.add"], "switching on twice registers once");
});

Deno.test("a plugin on when its code joins is enabled at once, and withdrawing disables it", () => {
  const host = new PluginHost({
    ...OPEN,
    stored: new Map([["tables", true]]),
  });
  let on = false;
  const withdraw = host.contribute("tables", {
    enable: () => void (on = true),
    disable: () => void (on = false),
  });
  assert(on);
  withdraw();
  assert(!on);
  host.set("tables", false);
  host.set("tables", true);
  assert(!on, "a withdrawn contribution is never run again");
});

Deno.test("turning off a plugin turns off what depends on it first, and turning on does the reverse", () => {
  const host = new PluginHost({
    ...OPEN,
    stored: new Map([["frames", true], ["presentations", true]]),
  });
  const order: string[] = [];
  for (const id of ["frames", "presentations"] as const) {
    host.contribute(id, {
      enable: () => void order.push(`on ${id}`),
      disable: () => void order.push(`off ${id}`),
    });
  }
  order.length = 0;
  host.set("frames", false);
  assertEquals(order, ["off presentations", "off frames"]);
  order.length = 0;
  host.set("frames", true);
  assertEquals(order, ["on frames", "on presentations"]);
});

Deno.test("a plugin whose code throws is reported and left off, and the others still run", () => {
  const told: string[] = [];
  const host = new PluginHost({
    ...OPEN,
    failed: (id) => told.push(id),
  });
  const cleaned: string[] = [];
  host.contribute("shapes", {
    enable: () => {
      throw new TypeError("could not register");
    },
    disable: () => void cleaned.push("shapes"),
  });
  let tables = false;
  host.contribute("tables", { enable: () => void (tables = true), disable: () => {} });
  host.replaceStored(new Map([["shapes", true], ["tables", true]]));
  assertEquals(told, ["shapes"]);
  assertEquals(cleaned, ["shapes"], "what it half registered is taken out");
  assert(tables);
  assert(host.failures.has("shapes"));
  assert(host.isEnabled("shapes"), "the switch itself stands, so the person can turn it off");
});

Deno.test("a plugin switched from inside a listener leaves every reader seeing the new state", () => {
  const host = new PluginHost(OPEN);
  const seen: boolean[] = [];
  host.onChange(() => {
    seen.push(host.isEnabled("tables"));
    if (host.isEnabled("tables")) host.set("shapes", false);
  });
  host.set("tables", true);
  assertEquals(seen, [true, true]);
  assert(!host.isEnabled("shapes"));
});

Deno.test("a listener that throws does not stop the others and the change still stands", () => {
  const host = new PluginHost(OPEN);
  let reached = false;
  host.onChange(() => {
    throw new TypeError("a listener failed");
  });
  host.onChange(() => {
    reached = true;
  });
  assertThrows(() => host.set("tables", true), TypeError, "a listener failed");
  assert(reached);
  assert(host.isEnabled("tables"));
});

Deno.test("the snapshot names every plugin once and cannot be changed", () => {
  const host = new PluginHost(OPEN);
  const snapshot = host.snapshot();
  assertEquals(Object.keys(snapshot.enabled), [...PLUGIN_IDS]);
  assert(Object.isFrozen(snapshot.enabled));
  assertEquals(Reflect.set(snapshot.enabled, "tables", true), false);
  assertEquals(snapshot.enabled["tables"], false);
});
