/**
 * @module
 * The worker's timing in a `search.describe` answer (ADR-0501): optional, so an answer from a
 * worker that does not take it reads as before, and refused when it is not a time. Hostile: negative,
 * infinite, huge and text values.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { SEARCH_DESCRIBE_REPLY } from "../src/search.ts";

/**
 * An answer with `workerMs` given, or left out.
 */
function answer(workerMs?: unknown): unknown {
  const base = { type: "search.describe.answer", id: 1, blocks: [] };
  return workerMs === undefined ? base : { ...base, workerMs };
}

Deno.test("describe timing: an answer reads with or without the worker's figures", () => {
  assert(check(SEARCH_DESCRIBE_REPLY, answer()).ok);
  const read = check(SEARCH_DESCRIBE_REPLY, answer({ import: 12.5, read: 1 }));
  assert(read.ok);
  assertEquals(read.value.workerMs, { import: 12.5, read: 1 });
});

Deno.test("describe timing: hostile figures are refused", () => {
  for (
    const bad of [
      { import: -1, read: 0 },
      { import: 0, read: Number.POSITIVE_INFINITY },
      { import: 1e12, read: 0 },
      { import: "12", read: 0 },
      { import: 1 },
      5,
      null,
    ]
  ) {
    assert(!check(SEARCH_DESCRIBE_REPLY, answer(bad)).ok, JSON.stringify(bad));
  }
});
