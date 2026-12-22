/**
 * @module
 * Whom a writer follows, in presence (#184, ADR-0227 addendum, protocol 40): `follows` is one
 * session, carried on the `presence` a writer sends, on each presence entry the server sends back,
 * on the page's `board.presence` call and on the core's presence view. Ordinary: a session reads
 * back as itself and presence without one still reads. Boundary: sixteen characters read, seventeen
 * do not. Hostile: malformed sessions, other value types, a list, prototype names.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  COLLABORATION_PROTOCOL_VERSION,
  CORE_METHOD_TABLE,
  FOLLOWS,
  parseClientMessage,
  PRESENCE_VIEW,
  readServerMessage,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const PEER = { kind: "person", name: "Ayo", session: "s3" };

/**
 * Whether each reader takes `follows`: the writer's message, the server's entry, the page's call
 * and the core's view.
 */
function readers(follows: unknown): boolean[] {
  const entry = { ...PEER, cursor: null, selection: [], follows };
  const call = { board: BOARD, cursor: null, selection: [], follows };
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], follows };
  return [
    parseClientMessage(message).ok,
    readServerMessage({ type: "presence", board: BOARD, presence: [entry] }).ok,
    check(CORE_METHOD_TABLE["board.presence"].params, call).ok,
    check(PRESENCE_VIEW, entry).ok,
  ];
}

Deno.test("follows: the protocol is version 40 or later, since 40 brought it", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 40, String(COLLABORATION_PROTOCOL_VERSION));
});

Deno.test("follows: a session reads back as itself everywhere presence goes", () => {
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], follows: "s7" };
  const parsed = parseClientMessage(message);
  assert(parsed.ok);
  assertEquals<unknown>(parsed.value, message);
  assertEquals(readers("s7"), [true, true, true, true]);
  const without = parseClientMessage({
    type: "presence",
    board: BOARD,
    cursor: null,
    selection: [],
  });
  assert(without.ok && !("follows" in without.value));
});

Deno.test("follows: boundary: an id of sixteen characters reads, seventeen and none do not", () => {
  assertEquals(readers(`s${"1".repeat(15)}`), [true, true, true, true]);
  assertEquals(readers(`s${"1".repeat(16)}`), [false, false, false, false]);
  assertEquals(readers(""), [false, false, false, false]);
  assert(!check(FOLLOWS, "").ok);
});

Deno.test("follows: hostile: other shapes and malformed sessions are refused", () => {
  for (
    const bad of [
      null,
      7,
      true,
      ["s1"],
      { session: "s1" },
      "has space",
      "../etc",
      "<b>s1</b>",
      "s1‮",
      "٣٤",
    ]
  ) {
    assertEquals(readers(bad), [false, false, false, false], JSON.stringify(bad));
  }
});

Deno.test("follows: hostile: prototype names are plain sessions or refused, and nothing is polluted", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const results = readers(word);
      assertEquals(new Set(results).size, 1, `${word}: the readers agree`);
    }
  });
});
