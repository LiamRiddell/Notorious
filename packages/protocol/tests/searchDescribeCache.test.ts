/**
 * @module
 * The describe request and answer with the worker's remembered words (ADR-0501): a request may leave
 * its history out to ask only for what the worker holds, an answer may name the blocks it could not
 * give, and both are bounded and checked. Hostile: an empty history, a list past the cap, ids that
 * are not ids and values that are not lists.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import {
  MAX_SEARCH_DESCRIBED,
  SEARCH_DESCRIBE_REPLY,
  SEARCH_DESCRIBE_REQUEST,
} from "../src/search.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * A request for `blocks` with `fields` added.
 */
function request(blocks: unknown, fields: Record<string, unknown> = {}): unknown {
  return { type: "search.describe", id: 1, board: BOARD, blocks, ...fields };
}

Deno.test("describe request: the history may be left out to ask for the words the worker holds", () => {
  const without = check(SEARCH_DESCRIBE_REQUEST, request(["s1"]));
  assert(without.ok);
  assertEquals(without.value.state, undefined);
  const withState = check(SEARCH_DESCRIBE_REQUEST, request(["s1"], { state: new Uint8Array([1]) }));
  assert(withState.ok);
});

Deno.test("describe request: hostile requests are refused", () => {
  for (
    const bad of [
      request(["s1"], { state: new Uint8Array(0) }),
      request(["s1"], { state: "bytes" }),
      request(["s1"], { state: null }),
      request([]),
      request(Array.from({ length: MAX_SEARCH_DESCRIBED + 1 }, (_value, at) => `s${at}`)),
      request(["a b"]),
      request("s1"),
    ]
  ) {
    assert(!check(SEARCH_DESCRIBE_REQUEST, bad).ok, JSON.stringify(bad));
  }
});

Deno.test("describe answer: the blocks it could not give are named in missing, and missing is bounded and optional", () => {
  const base = { type: "search.describe.answer", id: 1, blocks: [] };
  assert(check(SEARCH_DESCRIBE_REPLY, base).ok);
  const named = check(SEARCH_DESCRIBE_REPLY, { ...base, missing: ["s1", "__proto__"] });
  assert(named.ok);
  assertEquals(named.value.missing, ["s1", "__proto__"]);
  for (
    const bad of [
      { ...base, missing: "s1" },
      { ...base, missing: ["a b"] },
      {
        ...base,
        missing: Array.from({ length: MAX_SEARCH_DESCRIBED + 1 }, (_value, at) => `s${at}`),
      },
      { ...base, missing: [1] },
    ]
  ) {
    assert(!check(SEARCH_DESCRIBE_REPLY, bad).ok, JSON.stringify(bad));
  }
});
