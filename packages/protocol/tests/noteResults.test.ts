/**
 * @module
 * A note's results as the core sends them to the page, with the note's Total (ADR-0163,
 * `NOTE_RESULTS` in `coreBoard.ts`). Boundary: no Total, the shortest and the longest Total.
 * Hostile: an empty, overlong or wrongly typed Total, an inherited one, prototype words and
 * markup, which are read as text.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_NOTE_TOTAL, NOTE_RESULTS } from "../module.ts";

/**
 * A note's results with two lines, and `extra` fields.
 */
function results(extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    block: "n1",
    lines: [
      { line: 0, text: "2.00 km", error: false },
      { line: 1, text: "300.00 m", error: false },
    ],
    ...extra,
  };
}

Deno.test("note results: a Total is read with the lines, and a note without one has none", () => {
  const summed = check(NOTE_RESULTS, results({ total: "2.30 km" }));
  assert(summed.ok);
  assertEquals(summed.value.total, "2.30 km");
  const plain = check(NOTE_RESULTS, results());
  assert(plain.ok);
  assertEquals(Object.hasOwn(plain.value, "total"), false);
});

Deno.test("note results: boundary: the shortest and the longest Total", () => {
  assertEquals(MAX_NOTE_TOTAL, 200);
  assert(check(NOTE_RESULTS, results({ total: "0" })).ok);
  assert(check(NOTE_RESULTS, results({ total: "x".repeat(MAX_NOTE_TOTAL) })).ok);
  assert(!check(NOTE_RESULTS, results({ total: "x".repeat(MAX_NOTE_TOTAL + 1) })).ok);
  assert(!check(NOTE_RESULTS, results({ total: "" })).ok, "an empty Total is not one");
});

Deno.test("note results: hostile: a Total of the wrong type or inherited is refused", async () => {
  for (const total of [null, 5, true, ["2.30 km"], { text: "2.30 km" }]) {
    assert(!check(NOTE_RESULTS, results({ total })).ok, JSON.stringify(total));
  }
  await expectPrototypeUntouched(() => {
    const inherited = Object.assign(Object.create({ total: "2.30 km" }), results());
    const read = check(NOTE_RESULTS, inherited);
    assert(!read.ok || !Object.hasOwn(read.value, "total"), "an inherited Total is never read");
    const smuggled = JSON.parse(
      '{"block":"n1","lines":[],"total":"1 km","__proto__":{"polluted":true}}',
    );
    assert(!check(NOTE_RESULTS, smuggled).ok);
  });
});

Deno.test("note results: hostile: prototype words and markup are a Total's text", async () => {
  await expectPrototypeUntouched(() => {
    for (const total of [...PROTOTYPE_WORDS, "<script>alert(1)</script>"]) {
      const read = check(NOTE_RESULTS, results({ total }));
      assert(read.ok && read.value.total === total, total);
    }
  });
});
