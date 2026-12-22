/**
 * @module
 * The rules behind cursor chat (#985, ADR-0238). Ordinary: a message is cleaned and sent, one
 * every CHAT_GAP_MS, and another person's message is shown for CHAT_SHOW_MS from when it is first
 * seen. Boundary: exactly the gap, exactly the show time, a clock that goes backwards, a message
 * sent again after presence without it. Hostile: hidden and markup-shaped text, prototype words
 * as sessions, other value types, and a thousand people speaking at once.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { CHAT_GAP_MS, CHAT_SHOW_MS, isHiddenCharacter, MAX_CHAT } from "@notorious/protocol";
import { chatRefusalText, ChatSender, ChatWatch } from "../src/cursorChat.ts";
import type { PresenceEntry } from "@notorious/app/plugin";

/**
 * Someone on the board, saying `chat` or nothing.
 */
function entry(session: string, chat?: string): PresenceEntry {
  return {
    session,
    name: session,
    kind: "person",
    cursor: null,
    selection: [],
    ...(chat === undefined ? {} : { chat }),
  };
}

Deno.test("chat sender: a message is cleaned and sent; a second within the gap is refused", () => {
  const sender = new ChatSender();
  assertEquals(sender.attempt("  On   my way ", 0), { sent: true, text: "On my way" });
  assertEquals(sender.attempt("again", CHAT_GAP_MS - 1), { sent: false, refusal: "too_fast" });
  assertEquals(sender.attempt("again", CHAT_GAP_MS), { sent: true, text: "again" });
});

Deno.test("chat sender: an empty message is refused without spending the gap", () => {
  const sender = new ChatSender();
  assertEquals(sender.attempt("", 0), { sent: false, refusal: "empty" });
  assertEquals(sender.attempt("​ ‮", 1), { sent: false, refusal: "empty" });
  assertEquals(sender.attempt("hi", 2), { sent: true, text: "hi" });
});

Deno.test("chat sender: boundary: a clock that goes backwards, or is not a number, is too soon", () => {
  const sender = new ChatSender();
  sender.attempt("one", 10_000);
  assertEquals(sender.attempt("two", 5_000), { sent: false, refusal: "too_fast" });
  assertEquals(sender.attempt("two", Number.NaN), { sent: false, refusal: "too_fast" });
  assertEquals(sender.attempt("two", 10_000 + CHAT_GAP_MS), { sent: true, text: "two" });
});

Deno.test("chat sender: a message is cut to the limit", () => {
  const sent = new ChatSender().attempt("a".repeat(500), 0);
  assert(sent.sent && sent.text.length === MAX_CHAT);
});

Deno.test("chat sender: hostile: every edge text and value type is sent clean or refused by name", () => {
  for (const edge of [...TEXT_EDGES, ...VALUE_EDGES]) {
    const result = new ChatSender().attempt(edge, 0);
    if (result.sent) {
      assert(result.text.length > 0 && result.text.length <= MAX_CHAT);
      assert(
        [...result.text].every((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0)),
      );
    } else {
      assertEquals(result.refusal, "empty");
    }
  }
});

Deno.test("chat refusals: each says what is wrong in plain words", () => {
  assert(chatRefusalText("empty").includes("empty"));
  assert(chatRefusalText("too_fast").includes("Wait"));
});

Deno.test("chat watch: a message shows until CHAT_SHOW_MS after it was first seen", () => {
  const watch = new ChatWatch();
  assertEquals(watch.filter([entry("s1", "hi")], 1_000)[0]?.chat, "hi");
  assertEquals(watch.nextExpiry(1_000), 1_000 + CHAT_SHOW_MS);
  assertEquals(watch.filter([entry("s1", "hi")], 1_000 + CHAT_SHOW_MS - 1)[0]?.chat, "hi");
  const gone = watch.filter([entry("s1", "hi")], 1_000 + CHAT_SHOW_MS)[0];
  assert(gone !== undefined && !("chat" in gone), "expired exactly at the show time");
  assertEquals(watch.nextExpiry(1_000 + CHAT_SHOW_MS), undefined);
});

Deno.test("chat watch: a writer that never clears its message cannot keep it shown", () => {
  const watch = new ChatWatch();
  for (let time = 0; time < CHAT_SHOW_MS * 4; time += 500) {
    const shown = watch.filter([entry("s1", "stuck")], time)[0]?.chat;
    assertEquals(shown === "stuck", time < CHAT_SHOW_MS, `at ${time}`);
  }
});

Deno.test("chat watch: a new text, or the same text after a gap, starts afresh", () => {
  const watch = new ChatWatch();
  watch.filter([entry("s1", "one")], 0);
  assertEquals(watch.filter([entry("s1", "two")], CHAT_SHOW_MS + 1)[0]?.chat, "two");
  watch.filter([entry("s1")], CHAT_SHOW_MS + 2);
  assertEquals(watch.filter([entry("s1", "two")], CHAT_SHOW_MS * 3)[0]?.chat, "two");
});

Deno.test("chat watch: people are timed apart, and the ones gone are forgotten", () => {
  const watch = new ChatWatch();
  watch.filter([entry("s1", "a")], 0);
  const shown = watch.filter([entry("s1", "a"), entry("s2", "b")], 3_000);
  assertEquals(shown.map((one) => one.chat), ["a", "b"]);
  assertEquals(watch.nextExpiry(3_000), CHAT_SHOW_MS);
  watch.filter([entry("s2", "b")], 4_000);
  assertEquals(watch.nextExpiry(4_000), 3_000 + CHAT_SHOW_MS);
  watch.filter([], 4_000);
  assertEquals(watch.nextExpiry(4_000), undefined);
});

Deno.test("chat watch: hostile: prototype words as sessions and a thousand speakers", async () => {
  await expectPrototypeUntouched(() => {
    const watch = new ChatWatch();
    const people = [
      ...PROTOTYPE_WORDS.map((word) => entry(word, word)),
      ...Array.from({ length: 1_000 }, (_, index) => entry(`s${index}`, `m${index}`)),
    ];
    const shown = watch.filter(people, 0);
    assertEquals(shown.length, people.length);
    assertEquals(shown.filter((one) => one.chat !== undefined).length, people.length);
    assertEquals(watch.filter(people, CHAT_SHOW_MS).filter((one) => one.chat !== undefined), []);
  });
});
