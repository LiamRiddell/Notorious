/**
 * @module
 * Who a writer is bringing to its view, in presence (#184, ADR-0227): `bring` names everyone, or
 * up to MAX_BROUGHT sessions, carried on the `presence` a writer sends, on each presence entry
 * the server sends back, on the page's `board.presence` call and on the core's presence view.
 * Ordinary: a bring reads back as itself, and presence without one still reads. Boundary: no
 * sessions, exactly MAX_BROUGHT, one past it. Hostile: repeated and malformed sessions, extra
 * fields, other value types, prototype names as sessions.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  BRING,
  COLLABORATION_PROTOCOL_VERSION,
  CORE_METHOD_TABLE,
  MAX_BROUGHT,
  parseClientMessage,
  PRESENCE_VIEW,
  readServerMessage,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const PEER = { kind: "person", name: "Ayo", session: "s3" };

/**
 * Whether each reader takes `bring`: the writer's message, the server's entry, the page's call
 * and the core's view.
 */
function readers(bring: unknown): boolean[] {
  const entry = { ...PEER, cursor: null, selection: [], bring };
  const call = { board: BOARD, cursor: null, selection: [], bring };
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], bring };
  return [
    parseClientMessage(message).ok,
    readServerMessage({ type: "presence", board: BOARD, presence: [entry] }).ok,
    check(CORE_METHOD_TABLE["board.presence"].params, call).ok,
    check(PRESENCE_VIEW, entry).ok,
  ];
}

Deno.test("bring: the protocol is version 37 or later, since 37 brought it", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 37, String(COLLABORATION_PROTOCOL_VERSION));
});

Deno.test("bring: a bring reads back as itself everywhere presence goes", () => {
  const bring = { everyone: false, sessions: ["s4", "s5"] };
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], bring };
  const parsed = parseClientMessage(message);
  assert(parsed.ok);
  assertEquals<unknown>(parsed.value, message);
  assertEquals(readers(bring), [true, true, true, true]);
  assertEquals(readers({ everyone: true, sessions: [] }), [true, true, true, true]);
  // Presence from a writer bringing no one, or from before protocol 37, leaves it out.
  const without = parseClientMessage({
    type: "presence",
    board: BOARD,
    cursor: null,
    selection: [],
  });
  assert(without.ok && !("bring" in without.value));
});

Deno.test("bring: boundary: MAX_BROUGHT sessions read; one more does not", () => {
  const sessions = (count: number) => Array.from({ length: count }, (_, index) => `s${index + 1}`);
  assertEquals(readers({ everyone: false, sessions: sessions(0) }), [true, true, true, true]);
  assertEquals(readers({ everyone: false, sessions: sessions(MAX_BROUGHT) }), [
    true,
    true,
    true,
    true,
  ]);
  assertEquals(
    readers({ everyone: false, sessions: sessions(MAX_BROUGHT + 1) }),
    [false, false, false, false],
  );
});

Deno.test("bring: hostile: malformed and repeated sessions, and other shapes, are refused", () => {
  const refused = [
    { everyone: false, sessions: ["s1", "s1"] },
    { everyone: false, sessions: ["", "x", "S1", "s", "s1234567890123456", "s 1"] },
    { everyone: "yes", sessions: [] },
    { everyone: true },
    { sessions: [] },
    { everyone: true, sessions: [], extra: 1 },
    { everyone: true, sessions: "s1" },
    { everyone: true, sessions: [7] },
    [],
    "everyone",
    7,
    null,
  ];
  for (const bring of refused) {
    assertEquals(readers(bring), [false, false, false, false], JSON.stringify(bring));
  }
});

Deno.test("bring: hostile: prototype names as sessions are refused, and nothing is polluted", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(check(BRING, { everyone: false, sessions: [word] }).ok, false, word);
      assertEquals(check(BRING, { everyone: word, sessions: [] }).ok, false, word);
    }
  });
});
