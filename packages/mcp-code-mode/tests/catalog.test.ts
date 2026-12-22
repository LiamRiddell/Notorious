/**
 * The catalog: search and describe show only what it was built from, a name outside it reads as
 * one that does not exist, and hostile names and queries are answered calmly.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { agentCommands, ApiCatalog, MAX_RESULTS } from "../module.ts";

const commands = agentCommands(createRegistry().list());
const everything = new ApiCatalog(commands);
const boardOnly = new ApiCatalog(commands.filter((command) => !command.name.startsWith("vault.")));

Deno.test("catalog: a narrowed catalog searches, describes and lists only what it holds", () => {
  assert(boardOnly.search("agent key create").every((hit) => !hit.name.startsWith("vault.")));
  assert(boardOnly.search("search the vault").every((hit) => !hit.name.startsWith("vault.")));
  assert(!boardOnly.preamble().includes("vault."));
  assert(!boardOnly.declarations().includes("vault_"));
  assertEquals(boardOnly.has("vault.search"), false);
  assertEquals(everything.has("vault.search"), true);
});

Deno.test("catalog: a command outside the key reads exactly as one that does not exist", () => {
  const hidden = boardOnly.describe(["vault.agent.create"]);
  const missing = boardOnly.describe(["vault.nothing.here"]);
  assertEquals(hidden, "// vault.agent.create: no command of that name is open to you\n");
  assertEquals(missing, "// vault.nothing.here: no command of that name is open to you\n");
});

Deno.test("catalog: describe gives the declaration, the call and the example of a command", () => {
  const answer = everything.describe(["board.block.move"]);
  assertStringIncludes(answer, "// notorious.board(boardId).block.move(...)");
  assertStringIncludes(answer, "move(input: {");
  assertStringIncludes(answer, "@example await notorious.board(boardId).block.move(");
});

Deno.test("catalog: a namespace query lists that namespace, bounded", () => {
  const hits = everything.search("board.block.*", 500);
  assert(hits.length > 0 && hits.length <= MAX_RESULTS);
  assert(hits.every((hit) => hit.name.startsWith("board.block.")));
  assertEquals(everything.search("nothing.here.*"), []);
});

Deno.test("catalog: search finds an everyday command by its words", () => {
  assertEquals(everything.search("lock blocks", 2)[0]?.name, "board.block.lock");
  assert(
    everything.search("connect two blocks with an arrow", 2).some((hit) =>
      hit.name === "board.connector.add"
    ),
  );
});

/**
 * Queries an agent might send to break or slow search: empty, markup, wildcards, huge and
 * prototype names.
 */
const HOSTILE_QUERIES = [
  "",
  "   ",
  "<script>",
  "board.*",
  "*",
  "x".repeat(100_000),
  ...PROTOTYPE_WORDS,
];

/**
 * Names an agent might send to describe: prototype names, a comment closer that would declare
 * something, a look-alike with a zero-width space, and a huge one.
 */
const HOSTILE_NAMES = [
  ...PROTOTYPE_WORDS,
  "*/ declare const x: 1; /*",
  "board.block.add​",
  "x".repeat(10_000),
];

Deno.test("catalog: hostile queries and names are answered calmly and pollute nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const query of HOSTILE_QUERIES) assert(Array.isArray(everything.search(query)));
    // A limit that is not a sensible count is clamped to one to MAX_RESULTS.
    for (const limit of [-1, 0, Number.NaN, Number.POSITIVE_INFINITY, 1e9]) {
      const hits = everything.search("block", limit);
      assert(hits.length >= 1 && hits.length <= MAX_RESULTS, String(limit));
    }
    // Every hostile name reads as unknown, and nothing it carries is written back as code.
    for (const name of HOSTILE_NAMES) {
      const answer = everything.describe([name]);
      assert(answer.includes("no command of that name") || answer.includes("no such type"), name);
      assert(!answer.includes("declare const x"), name);
    }
  });
});

Deno.test("catalog: describe reads at most MAX_RESULTS names", () => {
  const names = Array.from({ length: 1_000 }, (_unused, index) => `missing.name${index}`);
  const answer = everything.describe(names);
  assertEquals(answer.split("\n").filter((line) => line.length > 0).length, MAX_RESULTS);
});
