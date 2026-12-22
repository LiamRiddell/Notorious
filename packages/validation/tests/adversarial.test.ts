/**
 * @module
 *
 * Adversarial tests of the validation package: what a hostile message or file could carry
 * (prototype names, oversized input, deep nesting, look-alike characters, script-shaped text)
 * and the odd values real callers pass. The answer is the value or a named refusal, never a
 * throw, and `Object.prototype` is unchanged afterwards.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import { ArgumentError } from "../errors.ts";
import {
  check,
  list,
  literal,
  number,
  object,
  optional,
  type Schema,
  text,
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

const card = object({
  title: text({ max: 200 }),
  size: optional(number({ min: 0, max: 1_000 })),
});

const message = variant("type", [
  object({ type: literal("edit"), card }),
  object({ type: literal("close") }),
]);

Deno.test("adversarial: a field named after a prototype property is refused", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const input = JSON.parse(`{"title":"a",${JSON.stringify(word)}:{"polluted":true}}`);
      const result = check(card, input);
      assert(!result.ok, word);
      assertEquals(result.problem.message, `unexpected field ${JSON.stringify(word)}`);
    }
  });
});

Deno.test("adversarial: a schema never describes a name every object inherits", () => {
  // Valibot would count an inherited name as present, so `{}` would seem to hold `toString`.
  for (const name of Object.getOwnPropertyNames(Object.prototype)) {
    const error = assertThrows(() => object({ [name]: optional(unknownValue()) }), ArgumentError);
    assertEquals(error.message, `an object schema cannot describe the inherited name "${name}"`);
  }
  assert(check(object({ prototype: optional(unknownValue()) }), {}).ok);
});

Deno.test("adversarial: a class instance or an inherited field is refused before any read", () => {
  let reads = 0;
  class Card {
    get title(): string {
      reads += 1;
      return "a";
    }
  }
  assertEquals(problem(card, new Card()), "must be a plain object");
  assertEquals(problem(card, Object.create({ title: "a" })), "must be a plain object");
  assertEquals(problem(card, new Date(0)), "must be a plain object");
  assertEquals(problem(message, Object.create({ type: "close" })), "must be a plain object");
  assertEquals(problem(list(card, { max: 1 }), [new Card()]), "must be a plain object");
  assertEquals(reads, 0);
});

Deno.test("adversarial: a polluted nested value never reaches the output", async () => {
  await expectPrototypeUntouched(() => {
    const input = JSON.parse('{"type":"edit","card":{"title":"a","__proto__":{"admin":true}}}');
    assert(!check(message, input).ok);
    const clean = check(message, JSON.parse('{"type":"edit","card":{"title":"a"}}'));
    assert(clean.ok);
    assertEquals(Object.getPrototypeOf(clean.value), Object.prototype);
    assertEquals(Object.keys(clean.value), ["type", "card"]);
  });
});

Deno.test("adversarial: a tag named after a prototype property is an unknown tag", () => {
  for (const word of PROTOTYPE_WORDS) {
    const result = check(message, { type: word });
    assert(!result.ok, word);
  }
});

Deno.test("adversarial: every kind of value is read or refused, never thrown", () => {
  VALUE_EDGES.forEach((edge, index) => {
    for (const schema of [card, message, list(card, { max: 2 })]) {
      const result = check(schema, edge);
      assert(result.ok || result.problem.message !== "", `value edge ${index}`);
    }
  });
});

Deno.test("adversarial: a huge list is refused before any item is read", () => {
  const cards = list(card, { max: 100 });
  const huge = Array.from({ length: 1_000_000 }, () => "not a card");
  const started = performance.now();
  const result = check(cards, huge);
  assert(!result.ok);
  assertEquals(result.problem.message, "must hold at most 100 items");
  assertFasterThan(performance.now() - started, 50, "refused without reading a million items");
});

Deno.test("adversarial: huge text is refused by length, and a huge key is cut short", () => {
  const longTitle = check(card, { title: "x".repeat(10_000_000) });
  assert(!longTitle.ok);
  assertEquals(longTitle.problem.message, "must be at most 200 characters");
  const longKey = check(card, { title: "a", ["k".repeat(100_000)]: 1 });
  assert(!longKey.ok);
  assert(longKey.problem.message.length < 100);
});

Deno.test("adversarial: deep nesting where an object is expected is refused at the top", () => {
  let deep: unknown = { title: "a" };
  for (let i = 0; i < 100_000; i++) deep = { card: deep };
  const result = check(card, deep);
  assert(!result.ok);
  assertEquals(result.problem.message, 'missing field "title"');
});

Deno.test("adversarial: look-alike and script-shaped text stays text", () => {
  for (
    const title of [
      "<script>alert(1)</script>",
      "‮gnp.exe",
      "zero​width",
      "١٢٣",
      "'; DROP TABLE cards; --",
    ]
  ) {
    assertEquals(check(card, { title }), { ok: true, value: { title } });
  }
});

Deno.test("adversarial: a value that only looks like a number is refused", () => {
  for (const size of ["5", "0x10", [5], { valueOf: () => 5 }, 5n, null, true]) {
    const result = check(card, { title: "a", size });
    assert(!result.ok, String(size));
    assertEquals(result.problem.path, "value.size");
  }
});
