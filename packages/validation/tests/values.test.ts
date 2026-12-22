/**
 * @module
 *
 * Tests of the single-value schemas: text, numbers, true or false, fixed values, sets of text
 * and anything at all, with ordinary, boundary and hostile inputs.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  boolean,
  bytes,
  check,
  type Infer,
  is,
  literal,
  number,
  oneOf,
  text,
  unknownValue,
} from "../module.ts";

/**
 * True when two types are the same type, for checking what a schema infers.
 */
type Same<Left, Right> = (<Probe>() => Probe extends Left ? 1 : 2) extends
  (<Probe>() => Probe extends Right ? 1 : 2) ? true : false;

/**
 * The message of the problem `check` finds, or "ok".
 */
function problem(schema: Parameters<typeof check>[0], value: unknown): string {
  const result = check(schema, value);
  return result.ok ? "ok" : result.problem.message;
}

Deno.test("text: reads text within its limits", () => {
  const name = text({ max: 5 });
  assertEquals(check(name, "Plan"), { ok: true, value: "Plan" });
  assertEquals(check(name, ""), { ok: true, value: "" });
  assertEquals(check(name, "12345"), { ok: true, value: "12345" });
  const proof: Same<Infer<typeof name>, string> = true;
  assert(proof);
});

Deno.test("text: refuses what is not text, too long, too short or out of form", () => {
  const code = text({ max: 4, min: 2, pattern: /^[a-z]+$/ });
  assertEquals(problem(code, 12), "must be text");
  assertEquals(problem(code, "abcde"), "must be at most 4 characters");
  assertEquals(problem(code, "a"), "must be at least 2 characters");
  assertEquals(problem(code, "AB"), "is not in the expected form");
  assertEquals(problem(code, "ab"), "ok");
});

Deno.test("text: refuses a lone surrogate but keeps a whole surrogate pair", () => {
  const note = text({ max: 10 });
  assertEquals(problem(note, "\uD800"), "holds a broken character (a lone surrogate)");
  assertEquals(problem(note, "a\uDC00b"), "holds a broken character (a lone surrogate)");
  assertEquals(problem(note, String.fromCodePoint(0x1f600)), "ok");
});

Deno.test("text: edge: every text edge is read or refused, never thrown", () => {
  const note = text({ max: 100_000 });
  for (const edge of TEXT_EDGES) {
    const result = check(note, edge);
    assert(result.ok || result.problem.message.length > 0, JSON.stringify(edge));
  }
});

Deno.test("number: reads finite numbers in range and turns minus zero into zero", () => {
  const offset = number({ min: -10, max: 10 });
  assertEquals(check(offset, 2.5), { ok: true, value: 2.5 });
  assertEquals(check(offset, -10), { ok: true, value: -10 });
  const zero = check(offset, -0);
  assert(zero.ok && Object.is(zero.value, 0));
});

Deno.test("number: refuses text, non-finite values, out of range and fractions when whole", () => {
  const count = number({ min: 0, max: 100, whole: true });
  // A whole number's refusals say "whole" whatever the value was instead.
  assertEquals(problem(count, "5"), "must be a whole number");
  assertEquals(problem(count, Number.NaN), "must be a whole number");
  assertEquals(problem(count, Number.POSITIVE_INFINITY), "must be a whole number");
  const share = number({ min: 0, max: 1 });
  assertEquals(problem(share, "0.5"), "must be a number");
  assertEquals(problem(share, Number.NaN), "must be a number");
  assertEquals(problem(count, 101), "must be from 0 to 100");
  assertEquals(problem(count, -1), "must be from 0 to 100");
  assertEquals(problem(count, 1.5), "must be a whole number");
});

Deno.test("number: a refusal given in words replaces every other refusal", () => {
  const format = number({
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
    whole: true,
    refusal: "must be a positive whole number",
  });
  assertEquals(check(format, 3), { ok: true, value: 3 });
  for (const value of ["1", 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, null]) {
    assertEquals(problem(format, value), "must be a positive whole number", String(value));
  }
  // Without whole, a fraction in range is still read.
  const share = number({ min: 0, max: 1, refusal: "must be a share from 0 to 1" });
  assertEquals(check(share, 0.5).ok, true);
  assertEquals(problem(share, 2), "must be a share from 0 to 1");
});

Deno.test("number: edge: every numeric edge is read in range or refused", () => {
  const safe = number({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });
  for (const edge of NUMERIC_EDGES) {
    const expected = Number.isFinite(edge) && Math.abs(edge) <= Number.MAX_SAFE_INTEGER;
    assertEquals(check(safe, edge).ok, expected, String(edge));
  }
});

Deno.test("boolean, literal and oneOf: read their values and name what they want", () => {
  assertEquals(check(boolean(), false), { ok: true, value: false });
  assertEquals(problem(boolean(), "true"), "must be true or false");
  assertEquals(check(literal("ping"), "ping"), { ok: true, value: "ping" });
  assertEquals(problem(literal("ping"), "pong"), 'must be "ping"');
  const side = oneOf(["left", "right"]);
  assertEquals(check(side, "right"), { ok: true, value: "right" });
  assertEquals(problem(side, "up"), "must be one of left, right");
  const proof: Same<Infer<typeof side>, "left" | "right"> = true;
  assert(proof);
});

Deno.test("unknownValue: reads every value as it is", () => {
  for (const edge of VALUE_EDGES) assert(is(unknownValue(), edge));
});

Deno.test("descriptions: a described schema reads the same values", () => {
  const described = text({ max: 3, description: "A short code." });
  assertEquals(problem(described, "abcd"), "must be at most 3 characters");
  assertEquals(problem(number({ min: 0, max: 1, description: "A share." }), 0.5), "ok");
  assertEquals(problem(boolean("Whether it is on."), true), "ok");
  assertEquals(problem(literal(1, "Version one."), 1), "ok");
  assertEquals(problem(oneOf(["a"], "The only choice."), "a"), "ok");
});

Deno.test("bytes: reads a Uint8Array within its limits", () => {
  const state = bytes({ min: 1, max: 4 });
  const value = new Uint8Array([1, 2]);
  assertEquals(check(state, value), { ok: true, value });
  assertEquals(problem(state, new Uint8Array(0)), "must hold at least 1 byte");
  assertEquals(problem(state, new Uint8Array(5)), "must be at most 4 bytes");
  assertEquals(check(bytes({ max: 0 }), new Uint8Array(0)).ok, true);
});

Deno.test("bytes: hostile: lists, buffers and look-alikes are not bytes", () => {
  const state = bytes({ max: 4 });
  for (const value of [[1, 2], new ArrayBuffer(2), new Uint16Array(1), "ab", null, { length: 1 }]) {
    assertEquals(problem(state, value), "must be bytes", String(value));
  }
  // A huge run is refused by its length alone, without reading a byte.
  assertEquals(problem(state, new Uint8Array(10_000_000)), "must be at most 4 bytes");
});

Deno.test("oneOf: a refusal given in words replaces the list of choices", () => {
  const kind = oneOf(["note", "frame"], undefined, "a block is a note or a frame");
  assertEquals(check(kind, "frame"), { ok: true, value: "frame" });
  assertEquals(problem(kind, "image"), "a block is a note or a frame");
  // Hostile: a prototype name or a near miss is refused with the same words, never echoed.
  for (const value of ["__proto__", "constructor", "Note", "note ", "", null]) {
    assertEquals(problem(kind, value), "a block is a note or a frame");
  }
});
