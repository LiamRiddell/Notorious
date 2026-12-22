/**
 * @module
 * Floating emoji in the protocol (#984, ADR-0237): the fixed set, the count, and `floating` on a
 * writer's presence, the server's entry, the page's call and the core's view. Ordinary: each emoji
 * of the set reads back as itself and presence without one still reads. Boundary: the count's
 * limits, a whole count only. Hostile: look-alikes (a skin tone, a variation selector, a
 * zero-width joiner, a letter from another script), prototype names, extra fields, other types.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  COLLABORATION_PROTOCOL_VERSION,
  CORE_METHOD_TABLE,
  FLOAT_GAP_MS,
  FLOATING,
  FLOATING_EMOJI,
  isFloatingEmoji,
  MAX_FLOATS,
  nextFloatCount,
  parseClientMessage,
  PRESENCE_VIEW,
  readServerMessage,
} from "../module.ts";

/**
 * A string of the code points given, so a look-alike is written as numbers and no glyph.
 */
function codes(...points: number[]): string {
  return String.fromCodePoint(...points);
}

const BOARD = "01JB8Q00000000000000000BRD";
const PEER = { kind: "person", name: "Ayo", session: "s3" };

/**
 * Whether each reader takes `floating`: the writer's message, the server's entry, the page's call
 * and the core's view.
 */
function readers(floating: unknown): boolean[] {
  const entry = { ...PEER, cursor: null, selection: [], floating };
  const call = { board: BOARD, cursor: null, selection: [], floating };
  const message = { type: "presence", board: BOARD, cursor: null, selection: [], floating };
  return [
    parseClientMessage(message).ok,
    readServerMessage({ type: "presence", board: BOARD, presence: [entry] }).ok,
    check(CORE_METHOD_TABLE["board.presence"].params, call).ok,
    check(PRESENCE_VIEW, entry).ok,
  ];
}

Deno.test("floating: the protocol is version 43 or later, since 43 brought it", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 43, String(COLLABORATION_PROTOCOL_VERSION));
});

Deno.test("floating: every emoji of the set reads back as itself everywhere presence goes", () => {
  assertEquals(FLOATING_EMOJI.length, 8);
  for (const emoji of FLOATING_EMOJI) {
    assert(isFloatingEmoji(emoji), emoji);
    assertEquals(readers({ emoji, count: 1 }), [true, true, true, true], emoji);
  }
  const without = parseClientMessage({
    type: "presence",
    board: BOARD,
    cursor: null,
    selection: [],
  });
  assert(without.ok);
  assertEquals(Reflect.has(without.value, "floating"), false);
  assertEquals(FLOAT_GAP_MS, 400);
});

Deno.test("floating: the count is a whole number from 1 to MAX_FLOATS", () => {
  const read = (count: unknown) => check(FLOATING, { emoji: "thumbs_up", count }).ok;
  assert(read(1));
  assert(read(MAX_FLOATS));
  for (const bad of [0, -1, MAX_FLOATS + 1, 1.5, Number.NaN, Infinity, "1", null, undefined]) {
    assertFalse(read(bad), String(bad));
  }
  assertEquals(nextFloatCount(0), 1);
  assertEquals(nextFloatCount(41), 42);
  assertEquals(nextFloatCount(MAX_FLOATS), 1, "starts again past the limit");
  for (const bad of [-1, 1.5, Number.NaN, Infinity, MAX_FLOATS + 5]) {
    assertEquals(nextFloatCount(bad), 1, String(bad));
  }
});

Deno.test("floating: look-alikes, other emoji and other types are refused everywhere", () => {
  // Written as code points, so no look-alike is a glyph in this file.
  const lookAlikes = [
    codes(0x1F44D, 0x1F3FD),
    codes(0x1F44D, 0xFE0F),
    codes(0x1F44D, 0x200B),
    codes(0x200B, 0x1F44D),
    codes(0x1F44D, 0x1F44D),
    codes(0x20, 0x1F44D),
    codes(0x202E, 0x1F44D),
    codes(0x1F44D),
    codes(0x1F44E),
    codes(0x430),
    "thumbs_down",
    "THUMBS_UP",
    "thumbs_up ",
    "thumbs_up\u200B",
    "thumbs\u200B_up",
    "thumbs_up".repeat(10_000),
    "a",
    "",
    "<b>",
  ];
  for (const emoji of lookAlikes) {
    assertFalse(isFloatingEmoji(emoji), JSON.stringify(emoji));
    assertEquals(readers({ emoji, count: 1 }), [false, false, false, false], JSON.stringify(emoji));
  }
  for (const value of [null, 0, true, [], {}, undefined, ["thumbs_up"]]) {
    assertFalse(isFloatingEmoji(value));
  }
  assertEquals(readers("thumbs_up"), [false, false, false, false]);
  assertEquals(readers({ emoji: "thumbs_up", count: 1, extra: true }), [
    false,
    false,
    false,
    false,
  ]);
  assertEquals(readers({ count: 1 }), [false, false, false, false]);
});

Deno.test("floating: prototype names are refused and Object.prototype is unchanged", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertFalse(isFloatingEmoji(word), word);
      assertEquals(readers({ emoji: word, count: 1 }), [false, false, false, false], word);
    }
  });
});
