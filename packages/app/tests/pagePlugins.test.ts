/**
 * @module
 * The page's plugin host follows what the core says (ADR-0357): every plugin is on until a snapshot
 * says otherwise and for a core too old to send one, a snapshot takes a hidden feature's commands
 * out of the page's registry (the palette, the keys and the toolbar read it) and a later one puts
 * them back, and a view that is hostile or names a plugin the page has no row for changes nothing
 * it should not.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { PLUGIN_IDS, PLUGINS } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import {
  applyPagePlugins,
  PAGE_PLUGINS,
  pagePluginIsOn,
  toolIsOn,
  toolOwner,
} from "../src/pagePlugins.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";

/**
 * A view with the plugins in `on` on and every other plugin off, as a public build sends it.
 */
function view(on: readonly string[]): PluginsView {
  return {
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, on.includes(id)])),
    pinned: [],
  };
}

Deno.test("the page starts with every plugin on, and a core that sends no plugins leaves them on", () => {
  applyPagePlugins(undefined);
  assert(PLUGIN_IDS.every((id) => PAGE_PLUGINS.isEnabled(id)));
  assert(PAGE_REGISTRY.get("board.connector.add") !== undefined);
});

Deno.test("a snapshot that turns a plugin off takes its commands out of the page, and a later one puts them back", () => {
  applyPagePlugins(
    view(["canvas", "notes", "links", "search", "markdownExport", "vault", "agents"]),
  );
  assertEquals(PAGE_REGISTRY.get("board.connector.add"), undefined);
  assertEquals(PAGE_REGISTRY.get("board.comment.add"), undefined);
  assert(PAGE_REGISTRY.get("board.block.move") !== undefined);
  assert(PAGE_REGISTRY.get("app.plugin.set") !== undefined);
  assertEquals(
    PAGE_REGISTRY.bindings().some((bound) => bound.command === "board.connector.add"),
    false,
  );
  applyPagePlugins(view([...PLUGIN_IDS]));
  assert(PAGE_REGISTRY.get("board.connector.add") !== undefined);
  applyPagePlugins(undefined);
});

Deno.test("a view that leaves a plugin out keeps it on, and one naming prototype words or unknown plugins changes nothing else", () => {
  const enabled = Object.fromEntries(
    PLUGIN_IDS.filter((id) => id !== "tables").map((id) => [id, true]),
  );
  applyPagePlugins({ enabled, pinned: [] });
  assert(PAGE_PLUGINS.isEnabled("tables"), "a plugin the view does not name stays on");
  const odd: Record<string, boolean> = { tables: false, hologram: false };
  for (const word of PROTOTYPE_WORDS) {
    Object.defineProperty(odd, word, { value: false, enumerable: true });
  }
  applyPagePlugins({ enabled: odd, pinned: [] });
  assert(!PAGE_PLUGINS.isEnabled("tables"));
  assert(
    PAGE_PLUGINS.isEnabled("shapes"),
    "other plugins are not turned off by words that name no plugin",
  );
  applyPagePlugins(undefined);
});

Deno.test("a plugin's own code reads whether it is on, following each snapshot (#4330)", () => {
  assert(pagePluginIsOn("history"), "on until the core says otherwise");
  applyPagePlugins(view(["canvas", "notes"]));
  assert(!pagePluginIsOn("history"));
  assert(pagePluginIsOn("notes"));
  applyPagePlugins(undefined);
  assert(pagePluginIsOn("history"));
});

Deno.test("a tool of a plugin that is off is not on the rail or in reach of a key, and Select and Hand always are", () => {
  applyPagePlugins(
    view(["canvas", "notes", "links", "search", "markdownExport", "vault", "agents"]),
  );
  for (const tool of ["sticky", "shape", "table", "mermaid", "stroke", "connect", "comment"]) {
    assertEquals(toolIsOn(tool), false, tool);
  }
  for (const tool of ["select", "hand", "note", "textBlock", "linkCard", "erase", "lasso"]) {
    assertEquals(toolIsOn(tool), true, tool);
  }
  for (const odd of [...PROTOTYPE_WORDS, 7, null, undefined, {}]) assertEquals(toolIsOn(odd), true);
  assertEquals(
    PAGE_REGISTRY.get("app.tool.set") !== undefined,
    true,
    "the command stays, only a hidden tool is unavailable",
  );
  applyPagePlugins(view([...PLUGIN_IDS]));
  assertEquals(toolIsOn("table"), true);
  applyPagePlugins(undefined);
});

Deno.test("a tool's owner is its feature's or its kind's plugin, and nothing for the basics or odd names (#1546)", () => {
  assertEquals(toolOwner("connect"), "connectors");
  assertEquals(toolOwner("comment"), "comments");
  assertEquals(toolOwner("sticky"), "stickies");
  assertEquals(toolOwner("table"), "tables");
  for (const basic of ["select", "hand", "erase", "lasso"]) {
    assertEquals(toolOwner(basic), undefined, basic);
  }
  // A core kind's tool is its core plugin's, which is always on.
  for (const kind of ["note", "textBlock", "linkCard"]) {
    const owner = toolOwner(kind);
    assert(PLUGINS.some((plugin) => plugin.id === owner && plugin.core), `${kind}: ${owner}`);
  }
  for (const odd of [...PROTOTYPE_WORDS, "", "Sticky", " sticky", 7, null, undefined, {}]) {
    assertEquals(toolOwner(odd), undefined, String(odd));
  }
});
