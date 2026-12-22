/**
 * @module
 * `batchRefusal` (#1567): a batch naming a command the registry does not hold now is `missing`,
 * whether no build has it or its plugin is off; a command outside the session's groups and an
 * entry naming a hidden kind are `not_allowed`; the first refusal stands for the whole batch.
 */
import "#every-plugin-model";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { batchRefusal, type BatchRegistry } from "../src/batchRefusal.ts";
import type { Scope } from "../module.ts";

/**
 * A registry that holds `known` and refuses a table add as a hidden kind.
 */
function registryOf(known: readonly string[]): BatchRegistry {
  const held = new Set(known);
  return {
    edit: (name) => (held.has(name) ? { name } : undefined),
    refusal: (name, input) =>
      held.has(name) && JSON.stringify(input).includes('"table"')
        ? "tables need the tables plugin"
        : null,
  };
}

const EVERYTHING: Scope = { readOnly: false, boards: "all" };
const REGISTRY = registryOf(["board.block.add", "board.block.remove", "board.comment.add"]);
const REMOVE = { command: "board.block.remove", input: { id: "n1" } };

Deno.test("batchRefusal: every entry known and allowed goes on", () => {
  assertEquals(batchRefusal(REGISTRY, EVERYTHING, [REMOVE, REMOVE]), null);
  assertEquals(batchRefusal(REGISTRY, EVERYTHING, []), null);
});

Deno.test("batchRefusal: a command no build has, or a hidden plugin's, is missing and named by its place", () => {
  for (const command of ["board.block.fly", "board.table.add"]) {
    const refusal = batchRefusal(REGISTRY, EVERYTHING, [REMOVE, { command, input: {} }]);
    assertEquals(refusal, { code: "missing", message: `command 2: no command named ${command}` });
  }
});

Deno.test("batchRefusal: a command outside the session's groups is not allowed", () => {
  const coreOnly: Scope = { ...EVERYTHING, groups: ["core"] };
  const refusal = batchRefusal(REGISTRY, coreOnly, [{ command: "board.comment.add", input: {} }]);
  assertEquals(refusal?.code, "not_allowed");
  assertEquals(refusal?.message, "command 1: this agent may not run board.comment.add");
});

Deno.test("batchRefusal: a known command naming a hidden kind is not allowed", () => {
  const table = { command: "board.block.add", input: { block: { kind: "table" } } };
  assertEquals(batchRefusal(REGISTRY, EVERYTHING, [REMOVE, table]), {
    code: "not_allowed",
    message: "command 2: tables need the tables plugin",
  });
});

Deno.test("batchRefusal: prototype words and an oversized name are missing, cut to 64 characters", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(
      batchRefusal(REGISTRY, EVERYTHING, [{ command: word, input: {} }])?.code,
      "missing",
    );
  }
  const long = "board." + "x".repeat(10_000);
  const refusal = batchRefusal(REGISTRY, EVERYTHING, [{ command: long, input: {} }]);
  assertEquals(refusal?.message, `command 1: no command named ${long.slice(0, 64)}`);
});

Deno.test("batchRefusal: the first refusal stands, so a missing command before a hidden kind is missing", () => {
  const table = { command: "board.block.add", input: { block: { kind: "table" } } };
  const fly = { command: "board.block.fly", input: {} };
  assertEquals(batchRefusal(REGISTRY, EVERYTHING, [fly, table])?.code, "missing");
  assertEquals(batchRefusal(REGISTRY, EVERYTHING, [table, fly])?.code, "not_allowed");
});
