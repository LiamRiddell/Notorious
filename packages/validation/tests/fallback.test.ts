/**
 * @module
 *
 * Tests of fallbacks: a value the schema reads is kept, and anything else, a missing field
 * included, becomes the fallback without a problem.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import {
  check,
  fieldsOf,
  type Infer,
  nullable,
  number,
  oneOf,
  text,
  withFallback,
} from "../module.ts";

/**
 * True when two types are the same type, for checking what a schema infers.
 */
type Same<Left, Right> = (<Probe>() => Probe extends Left ? 1 : 2) extends
  (<Probe>() => Probe extends Right ? 1 : 2) ? true : false;

const block = fieldsOf({
  kind: oneOf(["note", "frame"]),
  x: withFallback(number({ min: -10, max: 10 }), 0),
  title: withFallback(text({ max: 5 }), ""),
  parent: withFallback(nullable(text({ max: 3 })), null),
});

Deno.test("withFallback: keeps a value the schema reads", () => {
  assertEquals(check(block, { kind: "note", x: 3, title: "Hi", parent: "a" }), {
    ok: true,
    value: { kind: "note", x: 3, title: "Hi", parent: "a" },
  });
  const proof: Same<Infer<typeof block>, {
    kind: "note" | "frame";
    x: number;
    title: string;
    parent: string | null;
  }> = true;
  assertEquals(proof, true);
});

Deno.test("withFallback: a missing or wrong field becomes the fallback, never a problem", () => {
  assertEquals(check(block, { kind: "frame" }), {
    ok: true,
    value: { kind: "frame", x: 0, title: "", parent: null },
  });
  assertEquals(check(block, { kind: "note", x: 11, title: "longer", parent: 7 }), {
    ok: true,
    value: { kind: "note", x: 0, title: "", parent: null },
  });
  // A field without a fallback is still refused.
  assertEquals(check(block, { x: 1 }).ok, false);
});

Deno.test("withFallback: edge: every numeric and value edge reads or falls back", () => {
  const coordinate = withFallback(number({ min: -1e9, max: 1e9 }), 0);
  for (const edge of NUMERIC_EDGES) {
    const read = check(coordinate, edge);
    const expected = Number.isFinite(edge) && Math.abs(edge) <= 1e9 ? (edge === 0 ? 0 : edge) : 0;
    assertEquals(read, { ok: true, value: expected }, String(edge));
  }
  for (const edge of VALUE_EDGES) {
    assertEquals(check(withFallback(text({ max: 9 }), "-"), edge).ok, true);
  }
});

Deno.test("withFallback: hostile: an inherited field is never read in place of the fallback", async () => {
  await expectPrototypeUntouched(() => {
    const inherited = Object.create({ kind: "note", title: "Evil" });
    assertEquals(check(block, inherited).ok, false);
    const smuggled = JSON.parse('{"kind":"note","__proto__":{"title":"Evil"}}');
    // An own field named __proto__ is left unread, so the title is the fallback.
    assertEquals(check(block, smuggled), {
      ok: true,
      value: { kind: "note", x: 0, title: "", parent: null },
    });
  });
});
