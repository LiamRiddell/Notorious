/**
 * @module
 * What an agent or a person reads of a command names no other product (ADR-0656): not its title,
 * its description, nor the description of any parameter in its input. The list of names is kept
 * in one place, `tools/otherProducts.ts`. This guard checks the commands the shared packages
 * register; `apps/desktop/plugins/tests/noOtherProducts.test.ts` checks the same of the whole
 * composed registry, plugin commands included.
 */
import { assert, assertEquals } from "@std/assert";
import { type Command, createRegistry } from "../module.ts";
import { mentionsIn, wordsOfSchema } from "#other-products";

/**
 * Every labeled text a command shows: its title, its description and each parameter's words.
 */
function wordsOfCommand(command: Command): [string, string][] {
  return [
    [`${command.name} title`, command.title],
    [`${command.name} description`, command.description],
    ...wordsOfSchema(command.input.json).map((words, index): [string, string] => [
      `${command.name} parameter text ${index}`,
      words,
    ]),
  ];
}

Deno.test("no other product: no command title, description or parameter description names one", () => {
  const registry = createRegistry();
  const commands = registry.list();
  assert(commands.length > 100, "the registry is the one the app registers");
  const texts = commands.flatMap(wordsOfCommand);
  assert(texts.length > commands.length * 2, "every command's words were read");
  assertEquals(mentionsIn(texts), []);
});

Deno.test("no other product: the tools an agent is offered carry none either", () => {
  const registry = createRegistry();
  const texts: [string, string][] = registry.tools().flatMap((tool) => [
    [`${tool.name} title`, tool.title],
    [`${tool.name} description`, tool.description],
    ...wordsOfSchema(tool.inputSchema).map((words, index): [string, string] => [
      `${tool.name} schema text ${index}`,
      words,
    ]),
  ]);
  assertEquals(mentionsIn(texts), []);
});
