/**
 * The preamble is byte-stable (ADR-0413 decision 9): the same commands give the same bytes,
 * whatever order they come in and however often it is asked, so two keys with the same scope
 * share a provider's prompt cache. It names nothing about a key, a session or a time. Its size is
 * held to `code-mode.preamble.tokens` by `benchmarks/codeMode.ts`.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import { agentCommands, ApiCatalog, preambleOf } from "../module.ts";

const commands = agentCommands(createRegistry().list());

Deno.test("preamble: byte for byte the same across catalogs, orders and runs", () => {
  const first = new ApiCatalog(commands).preamble();
  const shuffled = [...commands].sort((left, right) =>
    (left.name.length % 7) - (right.name.length % 7) || (left.name < right.name ? 1 : -1)
  );
  for (let run = 0; run < 5; run += 1) {
    assertEquals(new ApiCatalog(shuffled).preamble(), first);
    assertEquals(new ApiCatalog(commands).preamble(), first);
  }
});

Deno.test("preamble: a different scope gives a different preamble", () => {
  const narrowed = new ApiCatalog(commands.filter((command) => command.effect === "read"));
  assertNotEquals(narrowed.preamble(), new ApiCatalog(commands).preamble());
});

Deno.test("preamble: it holds no time, no random part and no id", () => {
  const text = new ApiCatalog(commands).preamble();
  assert(!/\d{4}-\d{2}-\d{2}/.test(text), "no date");
  assert(!/[0-9A-HJKMNP-TV-Z]{26}/.test(text), "no board id");
  assert(!/notorious_[0-9a-f]{16}/.test(text), "no key");
});

Deno.test("preamble: an empty catalog still reads", () => {
  assert(preambleOf(0, []).includes("The API has 0 commands."));
  assertEquals(new ApiCatalog([]).search("anything"), []);
});
