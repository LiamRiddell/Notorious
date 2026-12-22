/**
 * @module
 *
 * Tests of the schemas made of other schemas: objects, optional and nullable values, lists,
 * unions and variants, and the types each infers.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "../errors.ts";
import {
  check,
  dictionary,
  fieldsOf,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  optional,
  text,
  union,
  variant,
} from "../module.ts";

/**
 * True when two types are the same type, for checking what a schema infers.
 */
type Same<Left, Right> = (<Probe>() => Probe extends Left ? 1 : 2) extends
  (<Probe>() => Probe extends Right ? 1 : 2) ? true : false;

const block = object({
  x: number({ min: -100, max: 100 }),
  title: text({ max: 20 }),
  tags: optional(list(text({ max: 8 }), { max: 3 })),
  parent: nullable(text({ max: 26 })),
});

const message = variant("type", [
  object({ type: literal("ping"), id: number({ min: 0, max: 99, whole: true }) }),
  object({ type: literal("close") }),
]);

/**
 * Where `check` finds the problem, and what it says, or "ok".
 */
function problem(schema: Parameters<typeof check>[0], value: unknown): string {
  const result = check(schema, value, "input");
  return result.ok ? "ok" : `${result.problem.path}: ${result.problem.message}`;
}

Deno.test("object: infers optional fields as optional and nullable ones as null", () => {
  type Block = Infer<typeof block>;
  const proof: Same<Block, {
    x: number;
    title: string;
    tags?: string[];
    parent: string | null;
  }> = true;
  assert(proof);
});

Deno.test("object: reads exactly the described fields into a new plain object", () => {
  const input = { x: 1, title: "Plan", parent: null };
  const result = check(block, input);
  assert(result.ok);
  assertEquals(result.value, input);
  assert(result.value !== input, "a new object, not the input");
  assertEquals(Object.getPrototypeOf(result.value), Object.prototype);
});

Deno.test("object: names the missing, the unexpected and the wrong field", () => {
  assertEquals(problem(block, { title: "a", parent: null }), 'input: missing field "x"');
  assertEquals(
    problem(block, { x: 1, title: "a", parent: null, extra: 1 }),
    'input: unexpected field "extra"',
  );
  assertEquals(problem(block, { x: "1", title: "a", parent: null }), "input.x: must be a number");
  assertEquals(problem(block, null), "input: must be an object");
  assertEquals(problem(block, "text"), "input: must be an object");
});

Deno.test("object: an optional field may be left out but never set to undefined", () => {
  assertEquals(problem(block, { x: 1, title: "a", parent: null, tags: ["one"] }), "ok");
  assertEquals(
    problem(block, { x: 1, title: "a", parent: null, tags: undefined }),
    "input.tags: must be a list",
  );
});

Deno.test("list: reads items, names the bad one and refuses a long list before reading it", () => {
  const tags = list(number({ min: 0, max: 9 }), { max: 3 });
  assertEquals(check(tags, [1, 2, 3]), { ok: true, value: [1, 2, 3] });
  assertEquals(problem(tags, [1, "2"]), "input[1]: must be a number");
  assertEquals(problem(tags, [1, 2, 3, 4]), "input: must hold at most 3 items");
  assertEquals(problem(tags, { length: 1 }), "input: must be a list");
  assertEquals(problem(list(text({ max: 1 }), { max: 1, description: "Tags." }), []), "ok");
});

Deno.test("variant: reads the option its tag names and refuses unknown tags", () => {
  type Message = Infer<typeof message>;
  const proof: Same<Message, { type: "ping"; id: number } | { type: "close" }> = true;
  assert(proof);
  assertEquals(check(message, { type: "close" }), { ok: true, value: { type: "close" } });
  assertEquals(problem(message, { type: "ping", id: 1.5 }), "input.id: must be a whole number");
  assertEquals(problem(message, { type: "open" }), "input.type: has no accepted type");
  assertEquals(problem(message, {}), "input.type: has no accepted type");
  assertEquals(problem(message, 7), "input: must be an object");
});

Deno.test("union: reads the first matching option", () => {
  const identifier = union([text({ max: 4 }), number({ min: 0, max: 9, whole: true })]);
  const proof: Same<Infer<typeof identifier>, string | number> = true;
  assert(proof);
  assertEquals(check(identifier, "ab"), { ok: true, value: "ab" });
  assertEquals(check(identifier, 3), { ok: true, value: 3 });
  assertEquals(problem(identifier, true), "input: is not in any of the accepted forms");
});

Deno.test("paths: odd field names are quoted and deep paths are joined", () => {
  const odd = object({
    "two words": object({ list: list(number({ min: 0, max: 1 }), { max: 2 }) }),
  });
  assertEquals(
    problem(odd, { "two words": { list: [0, 5] } }),
    'input["two words"].list[1]: must be from 0 to 1',
  );
});

Deno.test("edge: an array is never an object, even when every field is optional", () => {
  const loose = object({ note: optional(text({ max: 3 })) });
  assertEquals(problem(loose, []), "input: must be a plain object");
  assertEquals(problem(block, []), "input: must be a plain object");
  assertEquals(check(loose, Object.create(null)), { ok: true, value: {} });
});

Deno.test("dictionary: reads any field names with matching values", () => {
  const scores = dictionary(number({ min: 0, max: 10 }), { max: 3 });
  const proof: Same<Infer<typeof scores>, Record<string, number>> = true;
  assert(proof);
  assertEquals(check(scores, { a: 1, "two words": 2 }), {
    ok: true,
    value: { a: 1, "two words": 2 },
  });
  assertEquals(check(scores, {}), { ok: true, value: {} });
  assertEquals(problem(scores, { a: 11 }), "input.a: must be from 0 to 10");
});

Deno.test("dictionary: refuses lists, class instances, too many fields and inherited names", () => {
  const anything = dictionary(text({ max: 5 }), { max: 2, description: "Labels." });
  assertEquals(problem(anything, []), "input: must be a plain object");
  assertEquals(problem(anything, null), "input: must be an object");
  assertEquals(problem(anything, new Date(0)), "input: must be a plain object");
  assertEquals(problem(anything, { a: "", b: "", c: "" }), "input: must hold at most 2 fields");
  for (const name of ["__proto__", "constructor", "prototype"]) {
    assertEquals(
      problem(anything, JSON.parse(`{${JSON.stringify(name)}:"x"}`)),
      `input: has a field named "${name}", which is not allowed`,
    );
  }
  assertEquals(problem(anything, Object.assign(Object.create(null), { a: "x" })), "ok");
});

Deno.test("dictionary: with names, every field name must match, and a refusal names it", () => {
  const byBoard = dictionary(number({ min: 0, max: 10 }), { max: 3, names: /^b[0-9]$/ });
  assertEquals(check(byBoard, { b1: 1, b2: 2 }), { ok: true, value: { b1: 1, b2: 2 } });
  assertEquals(check(byBoard, {}), { ok: true, value: {} });
  assertEquals(
    problem(byBoard, { b1: 1, x: 2 }),
    'input: has a field named "x", which is not allowed',
  );
  for (const name of ["", "B1", "b10", "b1\n", "toString", "b\u0661"]) {
    const value = JSON.parse(`{${JSON.stringify(name)}:1}`);
    assert(problem(byBoard, value).includes("which is not allowed"), JSON.stringify(name));
  }
  assertEquals(problem(byBoard, { b1: 11 }), "input.b1: must be from 0 to 10");
});

Deno.test("fieldsOf: reads the described fields and leaves the rest unread", () => {
  const typed = fieldsOf({ type: text({ max: 8 }) });
  assertEquals(check(typed, { type: "ping", id: 1, extra: [] }), {
    ok: true,
    value: { type: "ping" },
  });
  assertEquals(problem(typed, { id: 1 }), 'input: missing field "type"');
  assertEquals(problem(typed, { type: 1 }), "input.type: must be text");
  assertEquals(problem(typed, ["ping"]), "input: must be a plain object");
  assertEquals(problem(typed, Object.create({ type: "ping" })), "input: must be a plain object");
  assertEquals(problem(typed, "ping"), "input: must be an object");
  const proof: Same<Infer<typeof typed>, { type: string }> = true;
  assert(proof);
});

Deno.test("fieldsOf: hostile: an inherited name is never described, a smuggled one never read", () => {
  assertThrows(() => fieldsOf({ toString: text({ max: 1 }) }), ArgumentError);
  const typed = fieldsOf({ type: text({ max: 8 }) });
  const smuggled = JSON.parse('{"type":"ping","__proto__":{"polluted":true}}');
  const read = check(typed, smuggled);
  assert(read.ok);
  assertEquals(Object.getPrototypeOf(read.value), Object.prototype);
  assertEquals(Object.keys(read.value), ["type"]);
});

Deno.test("list: size and plainness are checked before any item is read", () => {
  const tags = list(number({ min: 0, max: 9 }), { max: 2, min: 1 });
  // Every item is wrong, but the size is what is reported, so a huge list is never walked.
  assertEquals(problem(tags, ["a", "b", "c"]), "input: must hold at most 2 items");
  assertEquals(problem(tags, []), "input: must hold at least 1 item");
  const sparse: unknown[] = [1];
  sparse[1] = 2;
  delete sparse[0];
  assertEquals(problem(tags, sparse), "input: must be a plain list");
  assertEquals(problem(tags, Object.assign([1], { extra: true })), "input: must be a plain list");
  // Boundary: exactly the limits are read.
  assertEquals(problem(tags, [0]), "ok");
  assertEquals(problem(tags, [0, 9]), "ok");
});

Deno.test("list: hostile: a very long list of bad items is refused for its size", () => {
  const ids = list(text({ max: 4 }), { max: 10 });
  const result = check(ids, Array.from({ length: 1_000_000 }, () => ({ bad: true })), "input");
  assert(!result.ok);
  assertEquals(result.problem.message, "must hold at most 10 items");
  assertEquals(result.problem.tooLarge, true);
});

Deno.test("dictionary: the field count is checked before any value is read", () => {
  const scores = dictionary(number({ min: 0, max: 9 }), { max: 2 });
  assertEquals(problem(scores, { a: "x", b: "y", c: "z" }), "input: must hold at most 2 fields");
  assertEquals(problem(scores, { a: 1, b: 2 }), "ok");
  const result = check(scores, Object.fromEntries([["a", 1], ["b", 2], ["c", 3]]));
  assert(!result.ok);
  assertEquals(result.problem.tooLarge, true);
});
