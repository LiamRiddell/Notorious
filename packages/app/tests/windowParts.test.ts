/**
 * @module
 * What composePage takes of a plugin's window layers and title bar buttons (windowParts.ts): a
 * bad registration is left out and never reaches the window, where no boundary would hold it.
 * Hostile: a value that is not a list, entries that are strings, objects or null, more entries
 * than the window draws, a memo component, a plugin with neither part.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { memo, type ReactNode } from "react";
import type { PagePlugin } from "../src/plugins/pagePlugin.ts";
import {
  cleanWindowParts,
  MAX_TITLE_BAR_ITEMS,
  MAX_WINDOW_LAYERS,
} from "../src/plugins/windowParts.ts";

/**
 * A component to register.
 */
function Part(): ReactNode {
  return null;
}

/**
 * A plugin with the parts given, whatever they are: they are put on after it is made, as a
 * package that does not type check would.
 */
function pluginWith(parts: Record<string, unknown>): PagePlugin {
  const plugin: PagePlugin = { plugin: "presence", commands: { plugin: "presence", commands: [] } };
  for (const [name, value] of Object.entries(parts)) {
    Object.defineProperty(plugin, name, { value, enumerable: true });
  }
  return plugin;
}

Deno.test("window parts: a plugin with neither part is left as it is", () => {
  const plugin = pluginWith({});
  assertStrictEquals(cleanWindowParts(plugin), plugin);
});

Deno.test("window parts: good components are kept in order", () => {
  const cleaned = cleanWindowParts(
    pluginWith({ windowLayers: [Part], titleBarItems: [Part, Part] }),
  );
  assertEquals(cleaned.windowLayers?.length, 1);
  assertEquals(cleaned.titleBarItems?.length, 2);
});

Deno.test("window parts: a value that is not a list leaves no part", () => {
  for (const bad of ["nope", 7, { length: 2 }, null]) {
    const cleaned = cleanWindowParts(pluginWith({ windowLayers: bad, titleBarItems: bad }));
    assertEquals(cleaned.windowLayers, [], `${bad}`);
    assertEquals(cleaned.titleBarItems, [], `${bad}`);
  }
});

Deno.test("window parts: an entry that is not a component is dropped and the rest kept", () => {
  const cleaned = cleanWindowParts(
    pluginWith({ windowLayers: ["<script>", null, 3, {}, Part], titleBarItems: [undefined, Part] }),
  );
  assertEquals(cleaned.windowLayers?.length, 1);
  assertEquals(cleaned.titleBarItems?.length, 1);
});

Deno.test("window parts: a memo component is a component", () => {
  const cleaned = cleanWindowParts(pluginWith({ windowLayers: [memo(Part)] }));
  assertEquals(cleaned.windowLayers?.length, 1);
});

Deno.test("window parts: more entries than the window draws are cut", () => {
  const many = (count: number) => Array.from({ length: count }, () => Part);
  const cleaned = cleanWindowParts(
    pluginWith({ windowLayers: many(500), titleBarItems: many(MAX_TITLE_BAR_ITEMS + 3) }),
  );
  assertEquals(cleaned.windowLayers?.length, MAX_WINDOW_LAYERS);
  assertEquals(cleaned.titleBarItems?.length, MAX_TITLE_BAR_ITEMS);
});
