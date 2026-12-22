/**
 * @module
 * Tests of a comment as it travels (#208, ADR-0192): message text of 1 to 10,000 plain characters,
 * writers' names with no hidden characters, the three anchors and their fractions, a thread that
 * must hold a message, mentions read from the letters written (never from how they look), where a
 * pin is drawn for a block that moved, resized or went, and the seven comment edits read and
 * refused as the protocol reads them. The parts: `mentionsIn`, `namesAuthor`, `pinPosition`,
 * `alongLine`, `samePin`, `byMessageOrder`, `authorKey`, `excerptOf`, `cleanCommentText`.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  alongLine,
  authorKey,
  byMessageOrder,
  cleanCommentText,
  COMMENT_ANCHOR,
  COMMENT_AUTHOR,
  COMMENT_READ_POINTS,
  COMMENT_TEXT,
  COMMENT_THREAD,
  type CommentAnchor,
  type CommentAuthor,
  type CommentMessage,
  excerptOf,
  isCommentOperation,
  MAX_COMMENT_MENTIONS,
  MAX_COMMENT_TEXT,
  mentionsIn,
  namesAuthor,
  pinPosition,
  sameAuthor,
  samePin,
} from "../module.ts";
import { BOARD_OPERATION } from "../src/collaborationMessages.ts";

const SAM: CommentAuthor = { kind: "person", name: "Sam" };
const AGENT: CommentAuthor = { kind: "agent", name: "Agent 1" };

/**
 * A message at `createdAt` with id `id`.
 */
function message(id: string, createdAt: number): CommentMessage {
  return { id, author: SAM, text: "Hi", createdAt, mentions: [] };
}

Deno.test("comment text: 1 to 10,000 plain characters, markup as typed", () => {
  for (
    const text of ["Hi", "x".repeat(MAX_COMMENT_TEXT), "a\nb", "<script>alert(1)</script>", "a\tb"]
  ) {
    assert(check(COMMENT_TEXT, text).ok, text.slice(0, 20));
  }
  const refused = [
    "",
    " ",
    " Hi",
    "Hi ",
    "x".repeat(MAX_COMMENT_TEXT + 1),
    "a​b",
    "‮evil",
    "a\r\nb",
    "\u0000",
    "\uD800",
    "a b",
  ];
  for (const text of refused) {
    assert(!check(COMMENT_TEXT, text).ok, JSON.stringify(text.slice(0, 20)));
  }
});

Deno.test("cleanCommentText: line breaks as \\n, hidden characters out, joiners kept, idempotent", () => {
  assertEquals(cleanCommentText("a\r\nb\rc d"), "a\nb\nc\nd");
  assertEquals(cleanCommentText("  a​b‮  "), "ab");
  assertEquals(cleanCommentText("​​"), "");
  assertEquals(cleanCommentText("\u{1F468}‍\u{1F469}"), "\u{1F468}‍\u{1F469}");
  for (const text of ["x ​ y\r\n", "﻿", "a\u0000b"]) {
    assertEquals(cleanCommentText(cleanCommentText(text)), cleanCommentText(text));
  }
});

Deno.test("comment author: a kind and a plain name", () => {
  assert(check(COMMENT_AUTHOR, SAM).ok);
  for (const name of ["", " a", "a ", "a​b", "‮x", "x".repeat(81)]) {
    assert(!check(COMMENT_AUTHOR, { kind: "person", name }).ok, JSON.stringify(name));
  }
  assert(!check(COMMENT_AUTHOR, { kind: "robot", name: "x" }).ok);
  assert(!check(COMMENT_AUTHOR, { kind: "person", name: "x", id: "u1" }).ok, "no extra field");
});

Deno.test("comment anchor: a point, a block with fractions, a connector with a distance", () => {
  // Anchors that read, then ones that must not: out of range, wrong fields, extra fields.
  const good: unknown[] = [
    { type: "board", x: 0, y: 0 },
    { type: "board", x: -1e9, y: 1e9 },
    { type: "block", block: "b1", x: 0, y: 1 },
    { type: "block", block: "b1", x: 0.5, y: 0.5, at: { x: 3, y: 4 } },
    { type: "connector", connector: "c1", along: 0.25 },
  ];
  for (const anchor of good) assert(check(COMMENT_ANCHOR, anchor).ok, JSON.stringify(anchor));
  const bad: unknown[] = [
    { type: "board", x: 1e9 + 1, y: 0 },
    { type: "board", x: Number.NaN, y: 0 },
    { type: "board", x: Number.POSITIVE_INFINITY, y: 0 },
    { type: "board", x: "1", y: 0 },
    { type: "block", block: "b1", x: 1.01, y: 0 },
    { type: "block", block: "b1", x: -0.01, y: 0 },
    { type: "block", block: "", x: 0, y: 0 },
    { type: "block", block: "b 1", x: 0, y: 0 },
    { type: "connector", connector: "c1", along: 2 },
    { type: "frame", x: 0, y: 0 },
    { type: "board", x: 0, y: 0, extra: true },
    {},
    null,
  ];
  for (const anchor of bad) assert(!check(COMMENT_ANCHOR, anchor).ok, JSON.stringify(anchor));
});

Deno.test("comment thread: needs a message, at most 500, and reads prototype words as ordinary ids", () => {
  const thread = (messages: unknown[], id = "t1") => ({
    id,
    anchor: { type: "board", x: 0, y: 0 },
    createdBy: SAM,
    messages,
  });
  assert(check(COMMENT_THREAD, thread([message("m1", 1)])).ok);
  assert(!check(COMMENT_THREAD, thread([])).ok, "a thread without a message");
  const many = Array.from({ length: 500 }, (_, at) => message(`m${at}`, at));
  assert(check(COMMENT_THREAD, thread(many)).ok);
  assert(!check(COMMENT_THREAD, thread([...many, message("m500", 500)])).ok, "501 messages");
  for (const word of PROTOTYPE_WORDS) {
    assert(check(COMMENT_THREAD, thread([message(word, 1)], word)).ok, word);
  }
});

Deno.test("byMessageOrder: earlier first, ties by id, so replicas agree", () => {
  const messages = [message("b", 5), message("a", 5), message("z", 1), message("c", 9)];
  assertEquals(messages.toSorted(byMessageOrder).map((one) => one.id), ["z", "a", "b", "c"]);
  assertEquals(byMessageOrder(message("a", 1), message("a", 1)), 0);
});

Deno.test("authors: the same kind and name; a Map key that cannot collide with a prototype word", () => {
  assert(sameAuthor(SAM, { kind: "person", name: "Sam" }));
  assert(!sameAuthor(SAM, { kind: "agent", name: "Sam" }));
  assert(!sameAuthor(SAM, { kind: "person", name: "sam" }));
  assertEquals(authorKey(SAM), "person:Sam");
  assertEquals(authorKey({ kind: "agent", name: "__proto__" }), "agent:__proto__");
});

Deno.test("mentionsIn: a word-start @name of exactly one known writer, never by look", async () => {
  const known = [SAM, AGENT, { kind: "person" as const, name: "Ada Lovelace" }];
  assertEquals(mentionsIn("Hi @Sam!", known), [SAM]);
  assertEquals(mentionsIn("hi @sam", known), [SAM], "any case");
  assertEquals(mentionsIn("@Agent 1 and @Ada Lovelace, look", known), [AGENT, known[2]]);
  assertEquals(mentionsIn("mail me@Sam.example", known), [], "not at a word start");
  assertEquals(mentionsIn("@Samx", known), [], "the name must end");
  assertEquals(mentionsIn("@@Sam", known), [], "a doubled sign");
  assertEquals(mentionsIn("@Sam @Sam", known), [SAM], "once each");
  // A look-alike letter (Cyrillic о, fullwidth) names nobody.
  assertEquals(mentionsIn("@Fеnnic", known), []);
  assertEquals(mentionsIn("@Ｆennic", known), []);
  // A name two writers share cannot say which.
  const twins = [SAM, { kind: "agent" as const, name: "sam" }];
  assertEquals(mentionsIn("@Sam", twins), []);
  // Prototype words as names are ordinary.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const author = { kind: "agent" as const, name: word };
      assertEquals(mentionsIn(`@${word} hi`, [author]), [author]);
      assertEquals(mentionsIn(`@${word} hi`, []), []);
    }
  });
});

Deno.test("mentionsIn: bounded for hostile text and a crowd of writers", () => {
  const crowd = Array.from({ length: 200 }, (_, at) => ({
    kind: "person" as const,
    name: `Person${at}`,
  }));
  const text = crowd.map((one) => `@${one.name}`).join(" ");
  assertEquals(mentionsIn(text, crowd).length, MAX_COMMENT_MENTIONS);
  const started = performance.now();
  mentionsIn("@".repeat(100_000), crowd);
  mentionsIn("@Person1".repeat(10_000), crowd);
  assertFasterThan(performance.now() - started, 2_000, "no quadratic blowup");
});

Deno.test("namesAuthor: whether the text mentions that writer", () => {
  assert(namesAuthor("ping @Sam", SAM));
  assert(!namesAuthor("ping Sam", SAM));
  assert(!namesAuthor("ping @Samc", SAM));
});

Deno.test("pinPosition: a block pin follows moves and resizes, a gone block leaves the place", () => {
  const blocks = new Map([["b1", { x: 100, y: 200, w: 200, h: 100 }]]);
  const lookup = {
    block: (id: string) => blocks.get(id),
    connectorPoint: () => undefined,
  };
  const anchor: CommentAnchor = { type: "block", block: "b1", x: 0.5, y: 0.5 };
  assertEquals(pinPosition(anchor, lookup), { x: 200, y: 250, detached: false });
  blocks.set("b1", { x: 300, y: 200, w: 200, h: 100 });
  assertEquals(pinPosition(anchor, lookup), { x: 400, y: 250, detached: false }, "moved 200");
  blocks.set("b1", { x: 300, y: 200, w: 400, h: 100 });
  assertEquals(pinPosition(anchor, lookup), { x: 500, y: 250, detached: false }, "doubled width");
  blocks.clear();
  assertEquals(pinPosition(anchor, lookup), undefined, "gone with no place kept");
  assertEquals(
    pinPosition({ ...anchor, at: { x: 5, y: 6 } }, lookup),
    { x: 5, y: 6, detached: true },
  );
  assertEquals(pinPosition({ type: "board", x: 1, y: 2 }, lookup), { x: 1, y: 2, detached: false });
});

Deno.test("pinPosition and alongLine: a connector pin sits along the line, clamped", () => {
  const lookup = {
    block: () => undefined,
    connectorPoint: (_id: string, along: number) =>
      alongLine({ x: 0, y: 0 }, { x: 100, y: 50 }, along),
  };
  assertEquals(
    pinPosition({ type: "connector", connector: "c1", along: 0.5 }, lookup),
    { x: 50, y: 25, detached: false },
  );
  assertEquals(alongLine({ x: 0, y: 0 }, { x: 10, y: 10 }, 2), { x: 10, y: 10 });
  assertEquals(alongLine({ x: 0, y: 0 }, { x: 10, y: 10 }, -1), { x: 0, y: 0 });
  assertEquals(alongLine({ x: 0, y: 0 }, { x: 10, y: 10 }, Number.NaN), { x: 0, y: 0 });
});

Deno.test("samePin: the place pinned, not the place a removed block left", () => {
  const block: CommentAnchor = { type: "block", block: "b1", x: 0.5, y: 0.5 };
  assert(samePin(block, { ...block, at: { x: 1, y: 2 } }));
  assert(!samePin(block, { ...block, x: 0.6 }));
  assert(!samePin(block, { type: "board", x: 0.5, y: 0.5 }));
  assert(samePin({ type: "board", x: 1, y: 2 }, { type: "board", x: 1, y: 2 }));
  assert(
    !samePin({ type: "connector", connector: "c1", along: 0.1 }, {
      type: "connector",
      connector: "c1",
      along: 0.2,
    }),
  );
});

Deno.test("excerptOf: the first line, cut without splitting a character", () => {
  assertEquals(excerptOf("short", 10), "short");
  assertEquals(excerptOf("first line\nsecond", 40), "first line...");
  assertEquals(excerptOf("abcdefghij", 5), "abcde...");
  assertEquals(excerptOf("\u{1F600}\u{1F600}", 3), "\u{1F600}...");
  assertEquals(excerptOf("", 5), "");
});

Deno.test("comment edits: read as the protocol reads them, with no author or time", () => {
  // Edits as a client sends them: they read, and any that names an author or a time is refused.
  const draft = { id: "m1", text: "Hi", mentions: [] };
  const good: unknown[] = [
    { action: "comment", id: "t1", anchor: { type: "board", x: 1, y: 2 }, message: draft },
    { action: "commentReply", id: "t1", message: draft },
    { action: "commentEdit", id: "t1", message: draft },
    { action: "commentMessageRemove", id: "t1", message: "m1" },
    { action: "commentRemove", id: "t1" },
    { action: "commentMove", id: "t1", anchor: { type: "block", block: "b", x: 0, y: 0 } },
  ];
  for (const edit of good) {
    const read = check(BOARD_OPERATION, edit);
    assert(read.ok, JSON.stringify(edit));
    assert(read.ok && isCommentOperation(read.value));
  }
  const bad: unknown[] = [
    {
      action: "comment",
      id: "t1",
      anchor: { type: "board", x: 1, y: 2 },
      message: { ...draft, author: SAM },
    },
    {
      action: "comment",
      id: "t1",
      anchor: { type: "board", x: 1, y: 2 },
      message: { ...draft, createdAt: 1 },
    },
    {
      action: "comment",
      id: "t1",
      anchor: { type: "board", x: 1, y: 2 },
      message: { ...draft, text: "" },
    },
    {
      action: "commentReply",
      id: "t1",
      message: { ...draft, mentions: Array.from({ length: 21 }, () => SAM) },
    },
    { action: "commentRemove", id: "" },
    { action: "commentRemove" },
    { action: "commentRestore", thread: { id: "t1" } },
  ];
  for (const edit of bad) assert(!check(BOARD_OPERATION, edit).ok, JSON.stringify(edit));
});

Deno.test("resolve and read edits (#209): read as the protocol reads them, no extra fields", () => {
  const good: unknown[] = [
    { action: "commentResolve", id: "t1", resolved: true },
    { action: "commentResolve", id: "t1", resolved: false },
    { action: "commentRead", id: "t1" },
    { action: "commentRead", id: "t1", message: "m1" },
    { action: "commentUnread", id: "t1" },
    { action: "commentReadAll" },
  ];
  for (const edit of good) {
    const read = check(BOARD_OPERATION, edit);
    assert(read.ok, JSON.stringify(edit));
    assert(read.ok && isCommentOperation(read.value));
  }
  // A resolution carries no writer or time (the board stamps them), and a read names no reader.
  const bad: unknown[] = [
    { action: "commentResolve", id: "t1" },
    { action: "commentResolve", id: "t1", resolved: "yes" },
    { action: "commentResolve", id: "t1", resolved: true, by: SAM },
    { action: "commentResolve", id: "t1", resolved: true, at: 1 },
    { action: "commentRead", id: "" },
    { action: "commentRead", id: "t1", reader: SAM },
    { action: "commentUnread" },
    { action: "commentReadAll", id: "t1" },
  ];
  for (const edit of bad) {
    assert(!check(BOARD_OPERATION, edit).ok, JSON.stringify(edit));
  }
});

Deno.test("thread resolution: who and when, a time that is a whole safe number", () => {
  const base = {
    id: "t1",
    anchor: { type: "board", x: 0, y: 0 },
    createdBy: SAM,
    messages: [message("m1", 1)],
  };
  assert(check(COMMENT_THREAD, { ...base, resolved: { by: AGENT, at: 5 } }).ok);
  assert(check(COMMENT_THREAD, base).ok);
  for (const at of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
    assert(
      !check(COMMENT_THREAD, { ...base, resolved: { by: SAM, at } }).ok,
      String(at),
    );
  }
  assert(!check(COMMENT_THREAD, { ...base, resolved: { at: 1 } }).ok);
});

Deno.test("read points: a list of thread and message id pairs", () => {
  assert(check(COMMENT_READ_POINTS, []).ok);
  assert(check(COMMENT_READ_POINTS, [{ thread: "t1", message: "m1" }]).ok);
  assert(!check(COMMENT_READ_POINTS, [{ thread: "t1" }]).ok);
  assert(!check(COMMENT_READ_POINTS, [{ thread: "", message: "m1" }]).ok);
  assert(
    !check(COMMENT_READ_POINTS, [{ thread: "t1", message: "m1", extra: 1 }]).ok,
  );
});
