/**
 * @module
 * A writer's summon count in presence (#151, ADR-0153): how many times it has asked everyone on
 * the board to come to its view, carried on the `presence` a writer sends, on each presence entry
 * the server sends back, and on the page's `board.presence` call and the core's presence view.
 * Ordinary: a count reads back as itself, and presence without one still reads. Boundary: zero
 * and MAX_SUMMONS. Hostile: fractions, negatives, numbers that are not finite, past the limit,
 * strings and objects, prototype names as counts.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  COLLABORATION_PROTOCOL_VERSION,
  CORE_METHOD_TABLE,
  MAX_SUMMONS,
  parseClientMessage,
  PRESENCE_VIEW,
  readServerMessage,
  SUMMON_COUNT,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const PEER = { kind: "person", name: "Ayo", session: "s3" };

/**
 * Whether each reader takes `summon`: the writer's message, the server's entry, the page's call
 * and the core's view.
 */
function readers(summon: unknown): boolean[] {
  const entry = { ...PEER, cursor: null, selection: [], summon };
  const call = { board: BOARD, cursor: null, selection: [], summon };
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], summon };
  return [
    parseClientMessage(message).ok,
    readServerMessage({ type: "presence", board: BOARD, presence: [entry] }).ok,
    check(CORE_METHOD_TABLE["board.presence"].params, call).ok,
    check(PRESENCE_VIEW, entry).ok,
  ];
}

Deno.test("summon count: the protocol is version 24 or later, since 24 brought it", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 24, String(COLLABORATION_PROTOCOL_VERSION));
});

Deno.test("summon count: a count reads back as itself everywhere presence goes", () => {
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], summon: 3 };
  const parsed = parseClientMessage(message);
  assert(parsed.ok);
  assertEquals<unknown>(parsed.value, message);
  const entry = { ...PEER, cursor: null, selection: [], summon: 3 };
  const read = readServerMessage({ type: "presence", board: BOARD, presence: [entry] });
  assert(read.ok);
  assertEquals<unknown>(read.value, { type: "presence", board: BOARD, presence: [entry] });
  assertEquals(readers(3), [true, true, true, true]);
  // Presence from a writer that never summoned, or before protocol 24, leaves it out.
  const without = parseClientMessage({
    type: "presence",
    board: BOARD,
    cursor: null,
    selection: [],
  });
  assert(without.ok && !("summon" in without.value));
});

Deno.test("summon count: boundary: zero and the limit read; one past it does not", () => {
  for (const count of [0, 1, MAX_SUMMONS]) assertEquals(readers(count), [true, true, true, true]);
  assertEquals(readers(MAX_SUMMONS + 1), [false, false, false, false]);
  const zero = check(SUMMON_COUNT, -0);
  assert(zero.ok && zero.value === 0, "minus zero reads as zero");
});

Deno.test("summon count: hostile: fractions, negatives, odd numbers and other values are refused", () => {
  for (const value of [...NUMERIC_EDGES, -1, 0.5, 2.000001]) {
    const reads = Number.isInteger(value) && value >= 0 && value <= MAX_SUMMONS;
    assertEquals(check(SUMMON_COUNT, value).ok, reads, String(value));
  }
  for (const odd of [null, "3", [3], { count: 3 }, true]) {
    assertEquals(readers(odd), [false, false, false, false], JSON.stringify(odd));
  }
});

Deno.test("summon count: hostile: prototype names as counts are refused", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(readers(word), [false, false, false, false], word);
    }
  });
});
