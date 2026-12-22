import { assert, assertEquals, assertThrows } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
import { ID_PATTERN, newId } from "../module.ts";

Deno.test("newId makes 26-character ids that sort by time", () => {
  const earlier = newId(1_000);
  const later = newId(2_000);
  assert(ID_PATTERN.test(earlier) && ID_PATTERN.test(later));
  assert(earlier < later);
  assertEquals(newId(0, (bytes) => bytes.fill(0)), "0".repeat(26));
  assertEquals(newId(2 ** 48 - 1, (bytes) => bytes.fill(31)).slice(0, 10), "7ZZZZZZZZZ");
});

Deno.test("newId refuses a time that does not fit in 48 bits", () => {
  for (
    const time of NUMERIC_EDGES.filter((edge) =>
      !(Number.isSafeInteger(edge) && edge >= 0 && edge < 2 ** 48)
    )
  ) {
    const error = assertThrows(() => newId(time), ArgumentOutOfRangeError, undefined, String(time));
    assertEquals(error.code, "argument.out-of-range");
  }
});

Deno.test("two ids made in the same millisecond differ", () => {
  const ids = new Set(Array.from({ length: 1_000 }, () => newId(5)));
  assertEquals(ids.size, 1_000);
});
