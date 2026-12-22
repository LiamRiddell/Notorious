/**
 * @module
 * The whole composed registry, plugin packages' commands included, names no other product in a
 * command's title, description or parameter description, and no plugin's English words do
 * (ADR-0656). The names are listed once, in `tools/otherProducts.ts`; the shared packages' own
 * commands and the app's catalogs have their own guards beside their tests.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import { mentionsIn, wordsOfSchema } from "#other-products";
import { PLUGIN_ENGLISH } from "#plugin-words";
import { CORE_PLUGIN_PACKAGES } from "../core.ts";

Deno.test("no other product: every composed command's title, description and parameters name none", () => {
  const commands = createRegistry(CORE_PLUGIN_PACKAGES).list();
  assert(commands.length > 200, "the plugin packages' commands are registered too");
  const texts: [string, string][] = commands.flatMap((command) => [
    [`${command.name} title`, command.title],
    [`${command.name} description`, command.description],
    ...wordsOfSchema(command.input.json).map((words, index): [string, string] => [
      `${command.name} parameter text ${index}`,
      words,
    ]),
  ]);
  assertEquals(mentionsIn(texts), []);
});

Deno.test("no other product: no plugin's English message names one", () => {
  const entries = Object.entries(PLUGIN_ENGLISH);
  assert(entries.length > 0, "the plugins' words are in hand");
  assertEquals(mentionsIn(entries), []);
});
