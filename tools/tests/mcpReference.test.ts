// The plugin packages' model parts join first, as the reference tool joins them (ADR-0368).
import "../../apps/desktop/plugins/modelJoin.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createRegistry, type JsonSchema, toolName } from "@notorious/commands";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  describeType,
  fieldRows,
  formatMarkdown,
  REFERENCE_PATH,
  renderReference,
} from "../mcpReference.ts";

const root = new URL("../../", import.meta.url);

/**
 * A list schema with every limit set.
 */
const LIST: JsonSchema = {
  type: "array",
  items: { type: "boolean" },
  maxItems: 3,
  minItems: 1,
  uniqueItems: true,
};

/**
 * An object holding an object.
 */
const NESTED: JsonSchema = {
  type: "object",
  properties: {
    block: { type: "object", properties: { id: { type: "boolean" } }, required: ["id"] },
  },
  required: [],
};

Deno.test("mcp reference: the checked-in page is exactly what the registry writes", async () => {
  const want = await formatMarkdown(renderReference());
  const have = await Deno.readTextFile(new URL(REFERENCE_PATH, root));
  assertEquals(have, want, "run `deno task mcp:reference`");
});

Deno.test("mcp reference: every command has its own section", () => {
  const page = renderReference();
  for (const command of createRegistry().list()) {
    assertStringIncludes(page, `### \`${toolName(command.name)}\``);
    assertStringIncludes(page, `Command \`${command.name}\``);
  }
});

Deno.test("mcp reference: each kind of value is described in words", () => {
  const cases: [JsonSchema, string][] = [
    [{ type: "string", maxLength: 5 }, "text, up to 5 characters"],
    [{ type: "integer", minimum: 0, maximum: 9 }, "whole number from 0 to 9"],
    [{ type: "boolean" }, "true or false"],
    [{ type: "string", enum: ["a", "b"] }, `"a", "b"`],
    [
      { anyOf: [{ type: "string", maxLength: 2 }, { type: "null" }] },
      "text, up to 2 characters or null",
    ],
    [LIST, "list of 1 to 3 (true or false), none twice"],
    [{}, "any value"],
  ];
  for (const [schema, words] of cases) assertEquals(describeType(schema), words);
});

Deno.test("mcp reference: nested fields are flattened to dotted paths", () => {
  assertEquals(fieldRows(NESTED), [
    "| `block` | no | object, fields below. |",
    "| `block.id` | yes | true or false. |",
  ]);
  assert(!renderReference().includes("|  |"), "no empty cells");
});

Deno.test("mcp reference: a list without items, and a number, are still described", () => {
  assertEquals(describeType({ type: "array", maxItems: 2 }), "list of 2 (any value)");
  assertEquals(describeType({ type: "number", minimum: -1, maximum: 1 }), "number from -1 to 1");
  assertEquals(
    describeType({ type: "array", maxItems: 0, minItems: 0 }),
    "list of 0 to 0 (any value)",
  );
});

Deno.test("mcp reference: malformed parts are described as any value, never thrown", () => {
  // anyOf, enum, items, properties and required that are not in their form are skipped.
  assertEquals(describeType({ anyOf: "string" }), "any value");
  assertEquals(describeType({ anyOf: [1, 2] }), "any value");
  assertEquals(describeType({ enum: [1, { a: 1 }] }), "any value");
  assertEquals(
    describeType({ type: "array", maxItems: 1, items: "boolean" }),
    "list of 1 (any value)",
  );
  assertEquals(fieldRows({ type: "object", properties: [] }), []);
  assertEquals(fieldRows({ properties: { a: { type: "boolean" } }, required: "a" }), [
    "| `a` | no | true or false. |",
  ]);
});

Deno.test("mcp reference: hostile: inherited or prototype-named parts are never read", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(describeType(Object.create({ anyOf: [{ type: "null" }] })), "any value");
    assertEquals(fieldRows(JSON.parse('{"properties":{"__proto__":{"type":"boolean"}}}')), []);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(describeType({ type: word }), "any value", word);
      assertEquals(fieldRows({ properties: { [word]: { type: "boolean" } } }).length <= 1, true);
    }
  });
});
