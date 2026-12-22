/**
 * @module
 * A board timer in presence (#993, ADR-0240): `timer` carries `left`, `length` and `paused` on
 * the `presence` a writer sends, on each presence entry the server sends back, on the page's
 * `board.presence` call and on the core's presence view. Ordinary: a timer reads back as itself,
 * and presence without one still reads. Boundary: 0, exactly MAX_TIMER_MS, one past it, `left`
 * equal to `length` and one past it. Hostile: fractions, negatives, NaN, Infinity, strings,
 * extra fields, prototype names as fields and values.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  COLLABORATION_PROTOCOL_VERSION,
  CORE_METHOD_TABLE,
  MAX_TIMER_MS,
  parseClientMessage,
  PRESENCE_VIEW,
  readServerMessage,
  TIMER,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const PEER = { kind: "person", name: "Ayo", session: "s3" };
const EVERYWHERE = [true, true, true, true];
const NOWHERE = [false, false, false, false];

/**
 * Whether each reader takes `timer`: the writer's message, the server's entry, the page's call
 * and the core's view.
 */
function readers(timer: unknown): boolean[] {
  const entry = { ...PEER, cursor: null, selection: [], timer };
  const call = { board: BOARD, cursor: null, selection: [], timer };
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], timer };
  return [
    parseClientMessage(message).ok,
    readServerMessage({ type: "presence", board: BOARD, presence: [entry] }).ok,
    check(CORE_METHOD_TABLE["board.presence"].params, call).ok,
    check(PRESENCE_VIEW, entry).ok,
  ];
}

Deno.test("timer: the protocol is version 48 or later, since 48 brought it", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 48, String(COLLABORATION_PROTOCOL_VERSION));
});

Deno.test("timer: a timer reads back as itself everywhere presence goes", () => {
  const timer = { left: 180_000, length: 300_000, paused: false };
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], timer };
  const parsed = parseClientMessage(message);
  assert(parsed.ok);
  assertEquals<unknown>(parsed.value, message);
  assertEquals(readers(timer), EVERYWHERE);
  assertEquals(readers({ ...timer, paused: true }), EVERYWHERE);
  // Presence from a writer with no timer, or from before protocol 48, leaves it out.
  const without = parseClientMessage({
    type: "presence",
    board: BOARD,
    cursor: null,
    selection: [],
  });
  assert(without.ok && !("timer" in without.value));
});

Deno.test("timer: boundary: 0 and 6 hours read, a millisecond more does not, left at most length", () => {
  assertEquals(readers({ left: 0, length: 0, paused: false }), EVERYWHERE);
  assertEquals(readers({ left: 0, length: MAX_TIMER_MS, paused: true }), EVERYWHERE);
  assertEquals(readers({ left: MAX_TIMER_MS, length: MAX_TIMER_MS, paused: false }), EVERYWHERE);
  assertEquals(readers({ left: 0, length: MAX_TIMER_MS + 1, paused: false }), NOWHERE);
  assertEquals(
    readers({ left: 60_001, length: 60_000, paused: false }),
    NOWHERE,
    "left past length",
  );
  assertEquals(MAX_TIMER_MS, 6 * 60 * 60 * 1000);
});

Deno.test("timer: hostile: fractions, negatives, non-numbers and other shapes are refused", () => {
  const refused = [
    { left: 1.5, length: 60_000, paused: false },
    { left: -1, length: 60_000, paused: false },
    { left: Number.NaN, length: 60_000, paused: false },
    { left: 0, length: Number.POSITIVE_INFINITY, paused: false },
    { left: "60000", length: 60_000, paused: false },
    { left: 0, length: 60_000, paused: "no" },
    { left: 0, length: 60_000 },
    { length: 60_000, paused: false },
    { left: 0, length: 60_000, paused: false, startedAt: 1 },
    [],
    "5:00",
    300_000,
    null,
  ];
  for (const timer of refused) {
    assertEquals(readers(timer), NOWHERE, JSON.stringify(timer));
  }
});

Deno.test("timer: hostile: prototype names as fields or values are refused, and nothing is polluted", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const base = { left: 0, length: 60_000, paused: false };
      assertEquals(check(TIMER, { ...base, [word]: 1 }).ok, false, word);
      assertEquals(check(TIMER, { ...base, paused: word }).ok, false, word);
      assertEquals(
        check(TIMER, JSON.parse(`{"left":0,"length":1,"paused":false,"${word}":{}}`)).ok,
        false,
        word,
      );
    }
  });
});
