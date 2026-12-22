/**
 * @module
 *
 * Tests of descriptions, the list options `min` and `unique`, and the JSON Schema each schema
 * writes out for MCP clients and the Core API reference.
 */
import { assert, assertEquals } from "@std/assert";
import {
  boolean,
  check,
  describe,
  dictionary,
  jsonSchema,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
  union,
  unknownValue,
  variant,
} from "../module.ts";

/**
 * The message a schema gives for `value`, or "ok" when it reads it.
 */
function problem(schema: Schema<unknown>, value: unknown): string {
  const result = check(schema, value);
  return result.ok ? "ok" : result.problem.message;
}

Deno.test("jsonSchema: values write out their type, limits and description", () => {
  assertEquals(jsonSchema(text({ max: 5, pattern: /^a+$/, description: "A run of a." })), {
    type: "string",
    maxLength: 5,
    pattern: "^a+$",
    description: "A run of a.",
  });
  assertEquals(jsonSchema(number({ min: 0, max: 9, whole: true })), {
    type: "integer",
    minimum: 0,
    maximum: 9,
  });
  assertEquals(jsonSchema(number({ min: -1.5, max: 1.5 })), {
    type: "number",
    minimum: -1.5,
    maximum: 1.5,
  });
  assertEquals(jsonSchema(boolean("Whether it is on.")), {
    type: "boolean",
    description: "Whether it is on.",
  });
  assertEquals(jsonSchema(literal(1)), { const: 1 });
  assertEquals(jsonSchema(oneOf(["a", "b"])), { enum: ["a", "b"], type: "string" });
  assertEquals(jsonSchema(unknownValue()), {});
});

Deno.test("jsonSchema: an object writes out its fields, and never a $schema line", () => {
  const shape = describe(
    object({ name: text({ max: 1 }), size: optional(number({ min: 0, max: 1 })) }),
    "A pair.",
  );
  assertEquals(jsonSchema(shape), {
    type: "object",
    properties: {
      name: { type: "string", maxLength: 1 },
      size: { type: "number", minimum: 0, maximum: 1 },
    },
    required: ["name"],
    additionalProperties: false,
    description: "A pair.",
  });
  assert(!Object.hasOwn(jsonSchema(shape), "$schema"));
});

Deno.test("jsonSchema: lists, dictionaries and choices write out their parts", () => {
  // A list's size limits and uniqueness are JSON Schema keywords of their own.
  assertEquals(jsonSchema(list(text({ max: 2 }), { max: 3, min: 1, unique: true })), {
    type: "array",
    items: { type: "string", maxLength: 2 },
    maxItems: 3,
    minItems: 1,
    uniqueItems: true,
  });
  // A dictionary's field count is checked before its values, and written as maxProperties.
  assertEquals(jsonSchema(dictionary(unknownValue(), { max: 4 })), {
    type: "object",
    propertyNames: { type: "string" },
    additionalProperties: {},
    maxProperties: 4,
  });
  // A choice between shapes is anyOf; a variant, whose options never overlap, is oneOf.
  assertEquals(jsonSchema(nullable(text({ max: 2 }))), {
    anyOf: [{ type: "string", maxLength: 2 }, { type: "null" }],
  });
  assertEquals(jsonSchema(union([boolean(), literal(0)])), {
    anyOf: [{ type: "boolean" }, { const: 0 }],
  });
  const tagged = jsonSchema(variant("type", [object({ type: literal("x") })]));
  assertEquals(tagged, {
    oneOf: [{
      type: "object",
      properties: { type: { const: "x" } },
      required: ["type"],
      additionalProperties: false,
    }],
  });
});

Deno.test("jsonSchema: edge: a list without min or unique writes neither", () => {
  assertEquals(jsonSchema(list(boolean(), { max: 0 })), {
    type: "array",
    items: { type: "boolean" },
    maxItems: 0,
  });
});

Deno.test("jsonSchema: hostile: script-shaped names and patterns are written as plain text", () => {
  const name = "</script><script>alert(1)</script>";
  const written = jsonSchema(object({ [name]: text({ max: 1, pattern: /^"\\$/ }) }));
  assertEquals(written["required"], [name]);
  assertEquals(JSON.parse(JSON.stringify(written)), written);
});

Deno.test("describe: a description never changes what a schema reads", () => {
  const plain = text({ max: 3 });
  assertEquals(describe(plain), plain);
  const described = describe(plain, "A short code.");
  for (const value of ["abc", "abcd", 3, null, ""]) {
    assertEquals(problem(described, value), problem(plain, value), String(value));
  }
});

Deno.test("list: min and unique refuse short lists and repeats, after the size", () => {
  const schema = list(number({ min: -9, max: 9 }), { max: 3, min: 2, unique: true });
  assertEquals(problem(schema, [1, 2]), "ok");
  assertEquals(problem(schema, [1]), "must hold at least 2 items");
  assertEquals(problem(schema, [1, 2, 3, 4]), "must hold at most 3 items");
  assertEquals(problem(schema, [1, 1]), "names a value twice");
  // Minus zero reads as zero, so it repeats zero.
  assertEquals(problem(schema, [0, -0]), "names a value twice");
  assertEquals(problem(list(boolean(), { max: 2 }), [true, true]), "ok");
});

Deno.test("list: hostile: a sparse or decorated list is refused before its items are read", () => {
  const schema = list(text({ max: 1 }), { max: 3 });
  assertEquals(problem(schema, [, "a"]), "must be a plain list");
  assertEquals(problem(schema, Object.assign(["a"], { extra: "b" })), "must be a plain list");
  assertEquals(problem(schema, { 0: "a", length: 1 }), "must be a list");
  assertEquals(problem(schema, new Array(1_000_000)), "must hold at most 3 items");
});

Deno.test("the page's stand-in refuses to write JSON Schema, by name", async () => {
  const { jsonSchema: refused } = await import("../src/pageJsonSchema.ts");
  let message = "";
  try {
    refused(text({ max: 3 }));
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assertEquals(message, "JSON Schema is written by the core, not the page");
});
