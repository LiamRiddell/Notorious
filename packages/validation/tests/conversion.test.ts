/**
 * @module
 *
 * Tests of conversions: a value read, then written in one canonical form.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check, convert, jsonSchema, nullable, object, optional, refine, text } from "../module.ts";

const lowered = convert(
  refine(text({ max: 7 }), (value) => /^#[0-9a-f]{6}$/i.test(value), "must be a color"),
  (value) => value.toLowerCase(),
);

Deno.test("convert: a value read is written in its canonical form", () => {
  assertEquals(check(lowered, "#AABBCC"), { ok: true, value: "#aabbcc" });
  assertEquals(check(lowered, "#aabbcc"), { ok: true, value: "#aabbcc" });
});

Deno.test("convert: a value the schema refuses never reaches the conversion", () => {
  let calls = 0;
  const counted = convert(text({ max: 3 }), (value) => {
    calls += 1;
    return value;
  });
  for (const value of [5, null, "four", ...PROTOTYPE_WORDS]) check(counted, value);
  assertEquals(calls, 0);
  assertEquals(check(lowered, "#GGGGGG", "fill"), {
    ok: false,
    problem: { path: "fill", message: "must be a color" },
  });
});

Deno.test("convert: inside an object, an optional field and a nullable value", () => {
  const style = object({ fill: optional(nullable(lowered)) });
  assertEquals(check(style, { fill: "#ABCDEF" }), { ok: true, value: { fill: "#abcdef" } });
  assertEquals(check(style, { fill: null }), { ok: true, value: { fill: null } });
  assertEquals(check(style, {}), { ok: true, value: {} });
});

Deno.test("convert: the JSON Schema says what the value is before it converts", () => {
  assertEquals(jsonSchema(convert(text({ max: 7 }), (value) => value.length)), {
    type: "string",
    maxLength: 7,
  });
});
