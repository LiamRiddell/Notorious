import { assert, assertEquals, assertStrictEquals, assertThrows } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  boolean,
  InputError,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
} from "../module.ts";

/**
 * Reads `value` and answers the error's message, failing when the value is accepted.
 */
function refusal(schema: Schema<unknown>, value: unknown): string {
  const error = assertThrows(() => schema.read(value, "input"), InputError);
  assert(error.message.startsWith("input"), error.message);
  return error.message;
}

Deno.test("schema: text within its limit and pattern", () => {
  const schema = text({ max: 5, pattern: /^[a-z]+$/, description: "A word" });
  assertEquals(schema.read("abc", "input"), "abc");
  assertEquals(schema.read("abcde", "input"), "abcde");
  assertEquals(refusal(schema, "abcdef"), "input: must be at most 5 characters");
  assertEquals(refusal(schema, "ab1"), "input: is not in the expected form");
  assertEquals(refusal(schema, 5), "input: must be text");
  assertEquals(
    refusal(text({ max: 9 }), "a\uD800b"),
    "input: holds a broken character (a lone surrogate)",
  );
  assertEquals(text({ max: 9 }).read("𝒳", "input"), "𝒳");
  assertEquals(schema.json, {
    type: "string",
    maxLength: 5,
    pattern: "^[a-z]+$",
    description: "A word",
  });
});

Deno.test("schema: numbers are finite, in bounds, whole when asked, and never minus zero", () => {
  const schema = number({ min: -10, max: 10 });
  assertEquals(schema.read(-10, "input"), -10);
  assertEquals(schema.read(10, "input"), 10);
  assertStrictEquals(schema.read(-0, "input"), 0);
  assert(Object.is(schema.read(-0, "input"), 0));
  for (const value of [NaN, Infinity, -Infinity, 11, -11, "1", null, 1n]) refusal(schema, value);
  const whole = number({ min: 0, max: 100, whole: true });
  assertEquals(refusal(whole, 1.5), "input: must be a whole number");
  assertEquals(whole.json["type"], "integer");
  for (const value of NUMERIC_EDGES) {
    try {
      const read = schema.read(value, "input");
      assert(Number.isFinite(read) && read >= -10 && read <= 10);
    } catch (error) {
      assert(error instanceof InputError);
    }
  }
});

Deno.test("schema: booleans, fixed values and null", () => {
  assertEquals(boolean().read(false, "input"), false);
  refusal(boolean(), "true");
  refusal(boolean(), 0);
  const kind = oneOf(["note", "frame"] as const);
  assertEquals(kind.read("frame", "input"), "frame");
  for (const word of [...PROTOTYPE_WORDS, "Note", "note ", ""]) refusal(kind, word);
  const maybe = nullable(text({ max: 3 }));
  assertEquals(maybe.read(null, "input"), null);
  assertEquals(maybe.read("abc", "input"), "abc");
  refusal(maybe, undefined);
});

Deno.test("schema: lists are plain, bounded and free of repeats when asked", () => {
  const schema = list(text({ max: 3 }), { max: 3, min: 1, unique: true });
  assertEquals(schema.read(["a", "b"], "input"), ["a", "b"]);
  assertEquals(refusal(schema, []), "input: must hold at least 1 item");
  assertEquals(refusal(schema, ["a", "b", "c", "d"]), "input: must hold at most 3 items");
  assertEquals(refusal(schema, ["a", "a"]), "input: names a value twice");
  assertEquals(refusal(schema, ["a", 1]), "input[1]: must be text");
  // A sparse list, or one with a property beside its items, could hide an entry.
  assertEquals(refusal(schema, [, "a"]), "input: must be a plain list");
  const decorated = Object.assign(["a"], { extra: "b" });
  assertEquals(refusal(schema, decorated), "input: must be a plain list");
  refusal(schema, { 0: "a", length: 1 });
  // The length is checked before any item is read, so a huge list costs nothing.
  refusal(schema, new Array(1_000_000).fill("a"));
});

Deno.test("schema: objects have exactly their fields, and come out as new objects", () => {
  const schema = object({ id: text({ max: 9 }), note: optional(text({ max: 9 })) });
  const input = { id: "a" };
  const read = schema.read(input, "input");
  assertEquals(read, { id: "a" });
  assert(read !== input, "a new object");
  assert(!Object.hasOwn(read, "note"), "a field left out stays left out");
  assertEquals(schema.read({ id: "a", note: "b" }, "input"), { id: "a", note: "b" });
  assertEquals(refusal(schema, {}), `input: missing field "id"`);
  assertEquals(refusal(schema, { id: "a", di: "typo" }), `input: unexpected field "di"`);
  assertEquals(refusal(schema, { id: 1 }), "input.id: must be text");
  assertEquals(refusal(schema, { id: "a", note: null }), "input.note: must be text");
  refusal(schema, [{ id: "a" }]);
  assertEquals(
    refusal(
      schema,
      new (class Box {
        id = "a";
      })(),
    ),
    "input: must be a plain object",
  );
  assertEquals(refusal(schema, Object.create({ id: "a" })), "input: must be a plain object");
  // A null prototype is a plain object too.
  assertEquals(schema.read(Object.assign(Object.create(null), { id: "a" }), "input"), { id: "a" });
  assertEquals(schema.json, {
    type: "object",
    properties: { id: { type: "string", maxLength: 9 }, note: { type: "string", maxLength: 9 } },
    required: ["id"],
    additionalProperties: false,
  });
});

Deno.test("schema: hostile: prototype words and symbols never reach a command", async () => {
  const schema = object({ id: text({ max: 9 }) });
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      refusal(schema, JSON.parse(`{"id": "a", ${JSON.stringify(word)}: {"polluted": true}}`));
    }
    // A symbol never comes from JSON; one passed in process is left behind, not copied.
    const hidden = Symbol("hidden");
    const kept = schema.read({ id: "a", [hidden]: 1 }, "input");
    assertEquals(Object.getOwnPropertySymbols(kept), []);
    const read = schema.read(JSON.parse(`{"id": "__proto__"}`), "input");
    assertEquals(Object.getPrototypeOf(read), Object.prototype);
  });
});

Deno.test("schema: hostile: any value at all is read or refused, never thrown otherwise", () => {
  const schemas: Schema<unknown>[] = [
    text({ max: 9 }),
    number({ min: 0, max: 1 }),
    boolean(),
    oneOf(["a"] as const),
    list(text({ max: 1 }), { max: 2 }),
    object({ a: text({ max: 1 }) }),
  ];
  for (const schema of schemas) {
    for (const value of [...VALUE_EDGES, ...TEXT_EDGES, ...NUMERIC_EDGES]) {
      try {
        schema.read(value, "input");
      } catch (error) {
        assert(error instanceof InputError, String(error));
      }
    }
  }
});

Deno.test("schema: the JSON Schema is written when first read, kept, and not copied with the schema", () => {
  const schema = object({ first: text({ max: 3 }) });
  const written = schema.json;
  assertStrictEquals(schema.json, written);
  assertEquals(written["type"], "object");
  const copy = { ...schema };
  assertEquals(Object.keys(copy).includes("json"), false);
  assertEquals(typeof copy.read, "function");
  assertEquals(Object.keys(schema).includes("json"), false);
});

Deno.test("schema: one schema used in two objects writes the same JSON Schema in both", () => {
  const shared = text({ max: 3, description: "Shared" });
  const left = object({ first: shared });
  const right = object({ second: shared });
  assertEquals(left.json["properties"], {
    first: { type: "string", maxLength: 3, description: "Shared" },
  });
  assertEquals(right.json["properties"], {
    second: { type: "string", maxLength: 3, description: "Shared" },
  });
  assertEquals(shared.json, { type: "string", maxLength: 3, description: "Shared" });
});
