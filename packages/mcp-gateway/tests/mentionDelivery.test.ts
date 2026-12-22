/**
 * @module
 * The parts of telling an agent it was mentioned (#208, ADR-0192 addendum): the limit of 30 a
 * minute, the thread message and the notification's meta. Boundary: the 30th and 31st mention,
 * the window to the millisecond, a clock that goes back, a time that is not a number, a text at
 * the limit of a thread message. Hostile: markup and hidden characters in names and text stay
 * text, and the notification never carries the text.
 */
import { assert, assertEquals } from "@std/assert";
import { MAX_THREAD_MESSAGE, type MentionedMessage } from "@notorious/protocol";
import {
  MENTION_BURST,
  MENTION_WINDOW_MS,
  MentionLimit,
  mentionMeta,
  mentionText,
} from "../src/mentionDelivery.ts";

/**
 * A mention with `text`.
 */
function mention(text: string, name = "Sam"): MentionedMessage {
  return {
    type: "mentioned",
    board: "01JB8Q00000000000000000BRD",
    thread: "t1",
    message: "m1",
    author: { kind: "person", name },
    text,
    at: 5,
  };
}

Deno.test("mention limit: the burst is allowed and the next is not", () => {
  const limit = new MentionLimit();
  for (let at = 0; at < MENTION_BURST; at++) assert(limit.allow(1_000), `mention ${at + 1}`);
  assert(!limit.allow(1_000));
  assert(!limit.allow(1_000 + MENTION_WINDOW_MS - 1));
});

Deno.test("mention limit: a window after the first mention starts the count again", () => {
  const limit = new MentionLimit();
  for (let at = 0; at < MENTION_BURST; at++) limit.allow(0);
  assert(!limit.allow(MENTION_WINDOW_MS - 1));
  assert(limit.allow(MENTION_WINDOW_MS));
});

Deno.test("mention limit: a clock that goes back and a time that is no time", () => {
  const limit = new MentionLimit();
  for (let at = 0; at < MENTION_BURST; at++) limit.allow(10_000);
  assert(!limit.allow(10_000));
  assert(limit.allow(5_000), "an earlier clock starts again");
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert(!new MentionLimit().allow(bad));
  }
});

Deno.test("mention text: who, where and what, and always within a thread message", () => {
  const body = mentionText(mention("Please look"));
  assert(body.startsWith("Sam (person) mentioned you in comment thread t1 on board "));
  assert(body.includes("message m1:"));
  assert(body.endsWith("Please look"));
  const full = mentionText(mention("x".repeat(10_000), "n".repeat(120)));
  assert([...full].length <= MAX_THREAD_MESSAGE);
  assert(full.length > 0);
  assertEquals(mentionText(mention("a")).endsWith("a"), true);
});

Deno.test("mention text: markup and look-alike characters stay as written", () => {
  const body = mentionText(mention("<script>alert(1)</script> ‮evil", "<b>x</b>"));
  assert(body.includes("<script>alert(1)</script>"));
  assert(body.startsWith("<b>x</b> (person)"));
});

Deno.test("mention meta: ids and author, never the text", () => {
  const meta = mentionMeta(mention("secret words"));
  assertEquals(meta, {
    "notorious/mention": {
      thread: "t1",
      message: "m1",
      author: { kind: "person", name: "Sam" },
      at: 5,
    },
  });
  assert(!JSON.stringify(meta).includes("secret"));
});
