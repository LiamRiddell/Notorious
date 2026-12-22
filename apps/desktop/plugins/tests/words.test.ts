/**
 * The words of the plugin packages the app composes (ADR-0401): one slice for each plugin package
 * that hands the page a words part, in the plugins' table order, each the slice of the plugin that
 * hands it in, so the second script carries every word a composed plugin says and nothing for a
 * plugin that has none.
 */
import { assert, assertEquals } from "@std/assert";
import { PLUGIN_IDS } from "@notorious/plugins";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";
import { PLUGIN_WORDS } from "../words.ts";

Deno.test("each plugin package with a words part has its slice listed once, in table order", () => {
  const withWords = PAGE_PLUGIN_PACKAGES.filter((plugin) => plugin.words !== undefined);
  assert(withWords.length > 0);
  for (const plugin of withWords) assertEquals(plugin.words?.plugin, plugin.plugin, plugin.plugin);
  const listed = PLUGIN_WORDS.map((slice) => slice.plugin);
  assertEquals(new Set(listed), new Set(withWords.map((plugin) => plugin.plugin)));
  assertEquals(listed.length, new Set(listed).size, "a plugin's words listed twice");
  const order = (plugin: string) => PLUGIN_IDS.findIndex((id) => id === plugin);
  assertEquals(listed, [...listed].sort((one, other) => order(one) - order(other)));
});
