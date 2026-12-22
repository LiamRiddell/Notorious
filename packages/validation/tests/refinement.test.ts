/**
 * @module
 *
 * Tests of refinements: a rule about a value as a whole, checked after the schema reads it.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check, type Infer, nullable, object, refine, text } from "../module.ts";

const author = refine(
  object({ kind: nullable(text({ max: 8 })), name: nullable(text({ max: 8 })) }),
  (filter) => filter.kind !== null || filter.name !== null,
  "names a kind, a name or both",
);

Deno.test("refine: reads a value that keeps the rule", () => {
  assertEquals(check(author, { kind: "person", name: null }), {
    ok: true,
    value: { kind: "person", name: null },
  });
  const typed: Infer<typeof author> = { kind: null, name: "Ada" };
  assert(check(author, typed).ok);
});

Deno.test("refine: refuses a value that breaks the rule, at the value's own path", () => {
  assertEquals(check(author, { kind: null, name: null }, "author"), {
    ok: false,
    problem: { path: "author", message: "names a kind, a name or both" },
  });
});

Deno.test("refine: the schema's own problems come first, and the rule never sees raw input", () => {
  let calls = 0;
  const counted = refine(text({ max: 3 }), () => {
    calls += 1;
    return true;
  }, "never");
  assertEquals(check(counted, 5, "code"), {
    ok: false,
    problem: { path: "code", message: "must be text" },
  });
  assertEquals(check(counted, "abcd").ok, false);
  assertEquals(calls, 0);
});

Deno.test("refine: hostile: prototype words and a throwing rule are refusals, never throws", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(check(author, JSON.parse(`{"kind":null,"name":null,"${word}":1}`)).ok, false);
  }
  const throwing = refine(text({ max: 3 }), () => {
    throw new Error("rule");
  }, "never");
  assertEquals(check(throwing, "a", "code"), {
    ok: false,
    problem: { path: "code", message: "could not be read" },
  });
});
