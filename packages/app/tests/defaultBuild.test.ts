/**
 * @module
 * The guard for the public build, from the screen's side (ADR-0357): with only the core plugins on,
 * the command palette lists no row of a feature that is off, no key is bound to one, and the shortcut
 * dispatcher finds nothing to run for one; turning the plugin on brings its rows and keys back. A
 * plugin held back as unreleased (ADR-0403) is absent the same way, its kind's tools and rows with
 * it, and nothing on the page turns it on.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { createPluginRegistry } from "@notorious/commands";
import {
  kindsOf,
  PLUGIN_IDS,
  PluginHost,
  type PluginId,
  pluginOfCommand,
  PLUGINS,
} from "@notorious/plugins";
import { paletteRows } from "../src/commandPalette.ts";
import { applyPagePlugins, PAGE_PLUGINS, toolIsOn } from "../src/pagePlugins.ts";

const HIDDEN_TITLES = ["Add a table", "Add a comment", "Start a timer", "Start a vote"];

/**
 * Every optional plugin turned off by the device's choice: the public alpha starts with the plugins
 * it ships on (ADR-0424), so the palette's guard starts from a device that turned them all off.
 */
const ALL_OFF = new Map(
  PLUGINS.filter((plugin) => !plugin.core).map((plugin): [PluginId, boolean] => [plugin.id, false]),
);

Deno.test("with every optional plugin turned off the palette and keys name no feature, and turning one on brings them back", () => {
  const host = new PluginHost({ stored: ALL_OFF });
  const registry = createPluginRegistry(host);
  const rows = () => paletteRows(registry, () => true, "windows");
  for (const row of rows()) assertEquals(pluginOfCommand(row.name), undefined, row.name);
  for (const bound of registry.bindings()) {
    assertEquals(pluginOfCommand(bound.command), undefined, bound.command);
  }
  const titles = rows().map((row) => row.title);
  for (const title of HIDDEN_TITLES) assertFalse(titles.includes(title), title);
  assert(rows().some((row) => row.name === "app.view.zoom_in"), "the canvas basics are there");
  assert(rows().some((row) => row.name === "board.history.undo"), "undo is there");
  const before = rows().length;
  // The images plugin's view commands are the core's (ADR-0388); the tables plugin's are its own.
  host.set("images", true);
  assert(rows().length > before, "turning images on adds its rows");
  host.set("images", false);
  assertEquals(rows().length, before);
});

Deno.test("the page's dispatcher is told a hidden command is not available", () => {
  const registry = createPluginRegistry(new PluginHost({ stored: ALL_OFF }));
  assertEquals(registry.get("board.comment.add"), undefined);
  assertEquals(registry.get("app.timer.start"), undefined);
  assert(registry.get("board.block.move") !== undefined);
});

Deno.test("an unreleased plugin's rows, keys, kinds and tools are absent, and the page cannot turn it on", () => {
  const held = PLUGINS.filter((plugin) => plugin.availability === "unreleased");
  assert(held.length > 0, "one plugin at least is held back");
  const host = new PluginHost({ everyPluginOn: true });
  const registry = createPluginRegistry(host);
  const rows = () => paletteRows(registry, () => true, "windows");
  const before = rows().length;
  for (const plugin of held) {
    assertFalse(host.set(plugin.id, true), plugin.id);
    assertFalse(host.isEnabled(plugin.id));
    for (const row of rows()) assert(pluginOfCommand(row.name) !== plugin.id, row.name);
    for (const bound of registry.bindings()) assert(pluginOfCommand(bound.command) !== plugin.id);
  }
  assertEquals(rows().length, before);
  // The page holds back what the core's snapshot names, even where the snapshot says on.
  try {
    applyPagePlugins({
      enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
      pinned: [],
      unreleased: held.map((plugin) => plugin.id),
    });
    for (const plugin of held) {
      assertFalse(PAGE_PLUGINS.isEnabled(plugin.id), plugin.id);
      for (const kind of kindsOf(plugin.id)) {
        assertFalse(PAGE_PLUGINS.isKindEnabled(kind), kind);
        assertFalse(toolIsOn(kind), `no ${kind} tool on the rail`);
      }
    }
  } finally {
    applyPagePlugins(undefined);
  }
});

/**
 * The plugins the public alpha holds back until their own releases (the owner's choice for 0.33.0).
 */
const ALPHA_HOLDS = ["stamps", "tables", "diagrams", "layers", "tags", "voting", "sync"];

/**
 * The plugins the public alpha ships on by default: the owner's ship list (ADR-0424).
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

Deno.test("the public alpha's defaults are exactly the owner's ship list, and every held plugin is off", () => {
  const host = new PluginHost();
  assertEquals(
    PLUGINS.filter((plugin) => plugin.defaultOn).map((plugin) => plugin.id),
    ALPHA_SHIPS,
  );
  assertEquals(
    PLUGINS.filter((plugin) => host.isEnabled(plugin.id)).map((one) => one.id),
    ALPHA_SHIPS,
  );
  for (const id of ALPHA_HOLDS) assertFalse(host.isEnabled(id), id);
  const owners = paletteRows(createPluginRegistry(host), () => true, "windows").map((row) =>
    pluginOfCommand(row.name)
  );
  assert(owners.includes("presence"), "a shipping plugin's rows are there from the start");
  for (const id of ALPHA_HOLDS) assertFalse(owners.some((owner) => owner === id), id);
});

Deno.test("with every shipping plugin on, the alpha's palette and keys name no plugin held back", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const registry = createPluginRegistry(host);
  const held = (name: string) => {
    const owner = pluginOfCommand(name);
    return owner !== undefined && ALPHA_HOLDS.includes(owner);
  };
  for (const row of paletteRows(registry, () => true, "windows")) {
    assertFalse(held(row.name), row.name);
  }
  for (const bound of registry.bindings()) assertFalse(held(bound.command), bound.command);
  assertEquals(host.snapshot().unreleased, ALPHA_HOLDS);
  for (const id of ALPHA_HOLDS) assertFalse(host.set(id, true), id);
  // Presentations need frames and sub boards need links; both ship with what they need.
  assert(host.isEnabled("presentations") && host.isEnabled("subBoards"));
});
