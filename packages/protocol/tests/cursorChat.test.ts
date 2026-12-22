/**
 * @module
 * Cursor chat in presence (#985, ADR-0238). Ordinary: a message reads back as itself on the
 * writer's message, the server's entry, the page's call and the core's view, and presence without
 * one still reads. Boundary: one unit, exactly MAX_CHAT, one past it, a pair of units at the cut.
 * Hostile: hidden, direction and tag characters, markup-shaped text kept as text, prototype
 * words, other value types, and a server that refuses what a client of ours would never send.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import {
  CHAT_GAP_MS,
  CHAT_SHOW_MS,
  chatTextOf,
  COLLABORATION_PROTOCOL_VERSION,
  CORE_METHOD_TABLE,
  isShownChat,
  MAX_CHAT,
  parseClientMessage,
  PRESENCE_VIEW,
  readServerMessage,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const PEER = { kind: "person", name: "Ayo", session: "s3" };

/**
 * Whether each reader takes `chat`: the writer's message, the server's entry, the page's call and
 * the core's view.
 */
function readers(chat: unknown): boolean[] {
  const entry = { ...PEER, cursor: null, selection: [], chat };
  const call = { board: BOARD, cursor: null, selection: [], chat };
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], chat };
  return [
    parseClientMessage(message).ok,
    readServerMessage({ type: "presence", board: BOARD, presence: [entry] }).ok,
    check(CORE_METHOD_TABLE["board.presence"].params, call).ok,
    check(PRESENCE_VIEW, entry).ok,
  ];
}

Deno.test("cursor chat: the protocol is version 42 or later, since 42 brought it", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 42, String(COLLABORATION_PROTOCOL_VERSION));
});

Deno.test("cursor chat: the limits are what the docs say", () => {
  assertEquals([MAX_CHAT, CHAT_SHOW_MS, CHAT_GAP_MS], [80, 5_000, 1_000]);
});

Deno.test("cursor chat: a message reads back as itself everywhere presence goes", () => {
  const message = {
    type: "presence",
    board: BOARD,
    cursor: null,
    selection: [],
    chat: "On my way",
  };
  const parsed = parseClientMessage(message);
  assert(parsed.ok);
  assertEquals<unknown>(parsed.value, message);
  assertEquals(readers("On my way"), [true, true, true, true]);
  const without = parseClientMessage({
    type: "presence",
    board: BOARD,
    cursor: null,
    selection: [],
  });
  assert(without.ok && !("chat" in without.value));
});

Deno.test("cursor chat: boundary: one unit and MAX_CHAT read; none and one more do not", () => {
  assertEquals(readers("a"), [true, true, true, true]);
  assertEquals(readers("a".repeat(MAX_CHAT)), [true, true, true, true]);
  assertEquals(readers(""), [false, false, false, false]);
  assertEquals(readers("a".repeat(MAX_CHAT + 1)), [false, false, false, false]);
});

Deno.test("cursor chat: hostile: other value types and a broken character are refused", () => {
  for (const value of VALUE_EDGES) {
    if (typeof value === "string" || value === undefined) continue;
    assertEquals(readers(value), [false, false, false, false], Deno.inspect(value));
  }
  assertEquals(readers("\uD800"), [false, false, false, false]);
});

Deno.test("cursor chat: hostile: the server refuses text a client of ours would have cleaned", () => {
  const refused = [
    "a​b",
    "‮evil",
    "\u0000nul",
    "bom﻿",
    "tag\u{E0041}",
    "two  spaces",
    " leading",
    "trailing ",
    "line\nbreak",
    "tab\there",
  ];
  for (const chat of refused) {
    const result = parseClientMessage({
      type: "presence",
      board: BOARD,
      cursor: null,
      selection: [],
      chat,
    });
    assert(!result.ok, JSON.stringify(chat));
    assertEquals(result.code, "invalid");
  }
});

Deno.test("cursor chat: hostile: markup, prototype words and look-alikes are text, kept as typed", () => {
  const kept = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "${constructor}",
    "{{7*7}}",
    "'; DROP TABLE blocks; --",
    "аdmin",
    ...PROTOTYPE_WORDS,
  ];
  for (const chat of kept) {
    const result = parseClientMessage({
      type: "presence",
      board: BOARD,
      cursor: null,
      selection: [],
      chat,
    });
    assert(result.ok, chat);
    assert(result.value.type === "presence" && result.value.chat === chat);
  }
});

Deno.test("cursor chat: hostile: reading a message leaves Object.prototype alone", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) readers(word);
    readers({ __proto__: { polluted: true } });
  });
});

Deno.test("chatTextOf: ordinary text is kept, hidden characters and extra spaces are not", () => {
  assertEquals(chatTextOf("On my way"), "On my way");
  assertEquals(chatTextOf("  two   spaces  "), "two spaces");
  assertEquals(chatTextOf("a​b‮c\u0000d\u{E0041}"), "abcd");
  assertEquals(chatTextOf("line\nbreak\there"), "linebreakhere");
  assertEquals(
    chatTextOf("Caf\u00E9 \u{1F600} \u65E5\u672C\u8A9E"),
    "Caf\u00E9 \u{1F600} \u65E5\u672C\u8A9E",
  );
});

Deno.test("chatTextOf: boundary: empty and blank are empty; the cut never splits a pair", () => {
  assertEquals(chatTextOf(""), "");
  assertEquals(chatTextOf("   "), "");
  assertEquals(chatTextOf("​​"), "");
  assertEquals(chatTextOf("a".repeat(MAX_CHAT)).length, MAX_CHAT);
  assertEquals(chatTextOf("a".repeat(MAX_CHAT + 50)).length, MAX_CHAT);
  // An emoji is two units; one that would straddle the limit is left out whole.
  const straddle = `${"a".repeat(MAX_CHAT - 1)}\u{1F600}`;
  assertEquals(chatTextOf(straddle), "a".repeat(MAX_CHAT - 1));
  assert(chatTextOf(straddle).isWellFormed());
});

Deno.test("chatTextOf: hostile: every edge text comes out shown, short and idempotent", () => {
  for (const edge of TEXT_EDGES) {
    const once = chatTextOf(edge);
    assert(once.length <= MAX_CHAT, edge.slice(0, 20));
    assertEquals(chatTextOf(once), once);
    assert(once === "" || isShownChat(once), edge.slice(0, 20));
  }
});

Deno.test("isShownChat: only text exactly as chatTextOf leaves it, and something", () => {
  assert(isShownChat("hello"));
  assert(!isShownChat(""));
  assert(!isShownChat(" hello"));
  assert(!isShownChat("a​b"));
  assert(!isShownChat("a".repeat(MAX_CHAT + 1)));
});
