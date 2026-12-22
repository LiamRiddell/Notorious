/**
 * @module
 * The pure parts of comments on the canvas (#208, ADR-0192): the anchor a click makes, where a pin
 * is drawn and whether it is in view, the side a card opens on, relative times, the `@` the caret
 * is in and the people it offers, and the drafts a device keeps. Hostile: look-alike
 * names, an address that is not a mention, prototype words as draft keys, oversized and corrupt
 * stored drafts, numbers that are not finite.
 */
import "#plugin-words";
import { assert, assertEquals, assertMatch } from "@std/assert";
import { MAX_COMMENT_TEXT } from "@notorious/protocol";
import { SIZE } from "@notorious/ui";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  anchorAt,
  applyMention,
  CARD_SIZE,
  cardSide,
  detachedNote,
  distanceAlong,
  fullDate,
  insertAtCaret,
  MAX_DRAFTS,
  mentionOptions,
  mentionQuery,
  messageParts,
  NO_DRAFTS,
  PIN_SIZE,
  pinInView,
  pinScreen,
  postable,
  readDrafts,
  relativeTime,
  replyBadge,
  writeDrafts,
} from "../src/commentModel.ts";

const BLOCK = { x: 100, y: 100, w: 200, h: 100 };
const lookup = {
  block: (id: string) => id === "b1" ? BLOCK : undefined,
  connectorEnds: (id: string) =>
    id === "c1" ? { from: { x: 0, y: 0 }, to: { x: 100, y: 0 } } : undefined,
  connectorPoint: () => undefined,
};

Deno.test("comment model: a click anchors to the connector, then the block, then the board", () => {
  assertEquals(anchorAt({ x: 200, y: 150 }, { block: "b1" }, lookup), {
    type: "block",
    block: "b1",
    x: 0.5,
    y: 0.5,
  });
  assertEquals(anchorAt({ x: 25, y: 5 }, { connector: "c1", block: "b1" }, lookup), {
    type: "connector",
    connector: "c1",
    along: 0.25,
  });
  assertEquals(anchorAt({ x: 5, y: 6 }, {}, lookup), { type: "board", x: 5, y: 6 });
  // A block or connector the board does not hold pins to the board.
  assertEquals(anchorAt({ x: 5, y: 6 }, { block: "gone" }, lookup), { type: "board", x: 5, y: 6 });
  // A click just outside a block clamps to its edge.
  assertEquals(anchorAt({ x: 1000, y: -50 }, { block: "b1" }, lookup), {
    type: "block",
    block: "b1",
    x: 1,
    y: 0,
  });
});

Deno.test("comment model: distanceAlong clamps and survives a line of no length", () => {
  assertEquals(distanceAlong({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: -5, y: 3 }), 0);
  assertEquals(distanceAlong({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 50, y: 3 }), 1);
  assertEquals(distanceAlong({ x: 3, y: 3 }, { x: 3, y: 3 }, { x: 9, y: 9 }), 0);
  assertEquals(distanceAlong({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: NaN, y: 0 }), 0);
});

Deno.test("comment model: pinScreen follows the block and keeps a detached pin where it was", () => {
  const camera = { x: 0, y: 0, zoom: 2 };
  const onBlock = pinScreen({ type: "block", block: "b1", x: 0.5, y: 0.5 }, lookup, camera);
  assertEquals(onBlock, { point: { x: 400, y: 300 }, detached: false });
  const gone = pinScreen(
    { type: "block", block: "x", x: 0, y: 0, at: { x: 10, y: 20 } },
    lookup,
    camera,
  );
  assertEquals(gone, { point: { x: 20, y: 40 }, detached: true });
  assertEquals(pinScreen({ type: "block", block: "x", x: 0, y: 0 }, lookup, camera), undefined);
  assertEquals(
    pinScreen({ type: "board", x: 1, y: 1 }, lookup, { x: 0, y: 0, zoom: NaN }),
    undefined,
  );
});

Deno.test("comment model: a pin is in view when any of it is, and skipped when far off", () => {
  const view = { width: 800, height: 600 };
  assertEquals(pinInView({ x: 10, y: 10 }, view), true);
  assertEquals(pinInView({ x: -PIN_SIZE, y: 10 }, view), true);
  assertEquals(pinInView({ x: -PIN_SIZE - 1, y: 10 }, view), false);
  assertEquals(pinInView({ x: 10, y: -1 }, view), false);
  assertEquals(pinInView({ x: 5000, y: 5000 }, view), false);
  assertEquals(pinInView({ x: NaN, y: 0 }, view), false);
});

Deno.test("comment model: a card opens to the right and below unless that runs off", () => {
  const view = { width: 1000, height: 800 };
  assertEquals(cardSide({ x: 100, y: 100 }, view), { horizontal: "right", vertical: "below" });
  assertEquals(cardSide({ x: 900, y: 700 }, view), { horizontal: "left", vertical: "above" });
  // A pin too near the edge on both sides keeps the default rather than leaving the viewport.
  assertEquals(cardSide({ x: 100, y: 100 }, { width: 200, height: 200 }), {
    horizontal: "right",
    vertical: "below",
  });
});

Deno.test("comment model: relative times read as the reference whiteboard says them", () => {
  const now = 10_000_000_000;
  assertEquals(relativeTime(now - 5_000, now), "Just now");
  assertEquals(relativeTime(now - 60_000, now), "1 min ago");
  assertEquals(relativeTime(now - 5 * 60_000, now), "5 min ago");
  assertEquals(relativeTime(now - 3 * 3_600_000, now), "3 hr ago");
  assertEquals(relativeTime(now - 86_400_000, now), "1 day ago");
  assertEquals(relativeTime(now - 2 * 86_400_000, now), "2 days ago");
  assertEquals(relativeTime(0, 8 * 86_400_000, "UTC"), "Jan 1");
  // A time in the future, or one that is not a number, reads as just now.
  assertEquals(relativeTime(now + 1000, now), "Just now");
  assertEquals(relativeTime(NaN, now), "Just now");
  assertEquals(relativeTime(now, Infinity), "Just now");
});

Deno.test("comment model: the whole date on hover, and nothing for a time that is not one", () => {
  assertMatch(fullDate(Date.UTC(2026, 9, 16, 1, 28), "UTC"), /^October 16, 2026 at 1:28\s?AM$/);
  assertEquals(fullDate(NaN), "");
  assertEquals(fullDate(Infinity), "");
  assertEquals(fullDate(8.64e15 + 1), "");
});

Deno.test("comment model: a pin counts replies, not the first message, up to 99+", () => {
  assertEquals(replyBadge(0), null);
  assertEquals(replyBadge(1), null);
  assertEquals(replyBadge(2), "1");
  assertEquals(replyBadge(100), "99");
  assertEquals(replyBadge(101), "99+");
  assertEquals(replyBadge(500), "99+");
  // A count that is not a number shows nothing.
  assertEquals(replyBadge(NaN), null);
  assertEquals(replyBadge(-4), null);
  assertEquals(replyBadge(2.9), "1");
});

Deno.test("comment model: the note of a pin whose block or line was deleted", () => {
  const at = { x: 1, y: 2 };
  assertEquals(
    detachedNote({ type: "block", block: "b1", x: 0.5, y: 0.5, at }, true),
    "Attached block was deleted",
  );
  assertEquals(
    detachedNote({ type: "connector", connector: "c1", along: 0.5, at }, true),
    "Attached line was deleted",
  );
  assertEquals(detachedNote({ type: "block", block: "b1", x: 0.5, y: 0.5 }, false), null);
  // A pin on the board is never detached, whatever it is told.
  assertEquals(detachedNote({ type: "board", x: 1, y: 2 }, true), null);
});

Deno.test("comment model: the @ the caret is in", () => {
  assertEquals(mentionQuery("hello @an", 9), { start: 6, query: "an" });
  assertEquals(mentionQuery("@", 1), { start: 0, query: "" });
  assertEquals(mentionQuery("mail ana@example.com", 20), null);
  assertEquals(mentionQuery("@ana is here", 12), null);
  assertEquals(mentionQuery("hello", 99), null);
  assertEquals(mentionQuery("hello @an", -4), null);
});

Deno.test("comment model: the picker offers prefixes first, never the person, at most six", () => {
  const people = [
    { kind: "person", name: "Ana" },
    { kind: "person", name: "Joana" },
    { kind: "agent", name: "Analyst" },
    { kind: "person", name: "Ben" },
  ] as const;
  const names = (found: readonly { name: string }[]) => found.map((one) => one.name);
  assertEquals(names(mentionOptions(people, "an", null)), ["Ana", "Analyst", "Joana"]);
  assertEquals(names(mentionOptions(people, "an", people[0])), ["Analyst", "Joana"]);
  assertEquals(names(mentionOptions(people, "", null)), ["Ana", "Joana", "Analyst", "Ben"]);
  const many = Array.from({ length: 50 }, (_, at) => ({ kind: "person" as const, name: `P${at}` }));
  assertEquals(mentionOptions(many, "p", null).length, 6);
  // A look-alike name is its own person: the Cyrillic "а" is not Latin "a".
  assertEquals(names(mentionOptions([{ kind: "person", name: "аna" }], "an", null)), []);
});

Deno.test("comment model: choosing a person replaces the @ and what followed up to the caret", () => {
  assertEquals(applyMention("hi @an there", 6, 3, { kind: "person", name: "Ana" }), {
    text: "hi @Ana  there",
    caret: 8,
  });
});

Deno.test("comment model: postable is some shown text within the limit", () => {
  assertEquals(postable("hi"), true);
  assertEquals(postable("   "), false);
  assertEquals(postable(""), false);
  assertEquals(postable("x".repeat(10_001)), false);
  assertEquals(postable("x".repeat(10_000)), true);
});

Deno.test("comment model: drafts round trip and keep only text", () => {
  const drafts = {
    threads: [{ id: "t1", anchor: { type: "board" as const, x: 1, y: 2 }, text: "Hello" }],
    replies: { t9: "Later" },
  };
  assertEquals(readDrafts(writeDrafts(drafts)), drafts);
  const empty = writeDrafts({
    threads: [{ id: "t2", anchor: { type: "board", x: 1, y: 2 }, text: "  " }],
    replies: { a: "" },
  });
  assertEquals(readDrafts(empty), { threads: [], replies: {} });
});

Deno.test("comment model: hostile: corrupt, oversized and prototype-shaped stored drafts", () => {
  for (const raw of [null, "", "{", "[]", "null", "42", '"x"', '{"threads":5,"replies":[]}']) {
    assertEquals(readDrafts(raw), NO_DRAFTS, String(raw));
  }
  // A thread with a bad anchor, a bad id or text over the limit is skipped, the rest kept.
  const mixed = JSON.stringify({
    threads: [
      { id: "ok", anchor: { type: "board", x: 1, y: 1 }, text: "fine" },
      { id: "bad id!", anchor: { type: "board", x: 1, y: 1 }, text: "x" },
      { id: "far", anchor: { type: "board", x: 1e12, y: 1 }, text: "x" },
      { id: "long", anchor: { type: "board", x: 1, y: 1 }, text: "x".repeat(10_001) },
      { id: "nothing" },
      null,
    ],
    replies: { fine: "text", big: "x".repeat(10_001), n: 5 },
  });
  const read = readDrafts(mixed);
  assertEquals(read.threads.map((one) => one.id), ["ok"]);
  assertEquals(Object.keys(read.replies), ["fine"]);
  // Prototype words as reply keys stay own keys and change nothing shared.
  const words = JSON.stringify({
    threads: [],
    replies: Object.fromEntries(PROTOTYPE_WORDS.map((w) => [w, "x"])),
  });
  const hostile = readDrafts(words);
  assertEquals(Object.keys(hostile.replies).length > 0, true);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
  // No more than MAX_DRAFTS of either kind come back.
  const flood = JSON.stringify({
    threads: Array.from({ length: MAX_DRAFTS * 2 }, (_, at) => ({
      id: `along${at}`,
      anchor: { type: "board", x: 0, y: 0 },
      text: "x",
    })),
    replies: Object.fromEntries(Array.from({ length: MAX_DRAFTS * 2 }, (_, at) => [`r${at}`, "x"])),
  });
  const capped = readDrafts(flood);
  assertEquals(capped.threads.length, MAX_DRAFTS);
  assertEquals(Object.keys(capped.replies).length, MAX_DRAFTS);
});

const ANA_R = { kind: "person", name: "Ana Reyes" } as const;
const SCOUT = { kind: "agent", name: "Scout" } as const;

Deno.test("message parts: a mention the message carries is a chip with the name as it is", () => {
  assertEquals(messageParts("thanks @ana reyes, and @Scout too", [ANA_R, SCOUT]), [
    { kind: "text", text: "thanks " },
    { kind: "mention", text: "@Ana Reyes", author: ANA_R },
    { kind: "text", text: ", and " },
    { kind: "mention", text: "@Scout", author: SCOUT },
    { kind: "text", text: " too" },
  ]);
  // Plain text is one part, and nothing at all is no part.
  assertEquals(messageParts("no one", [ANA_R]), [{ kind: "text", text: "no one" }]);
  assertEquals(messageParts("", [ANA_R]), []);
});

Deno.test("message parts: a name not carried, inside a word, continued or look-alike stays text", () => {
  // Not among the message's mentions, so not a chip even if it is someone's name.
  assertEquals(messageParts("@Scout", [ANA_R]), [{ kind: "text", text: "@Scout" }]);
  // An address, @Scoutish and @@Scout are not mentions.
  assertEquals(messageParts("me@Scout @Scoutish @@Scout", [SCOUT]), [
    { kind: "text", text: "me@Scout @Scoutish @@Scout" },
  ]);
  // A Cyrillic "о" in Scout is another name.
  assertEquals(messageParts("@Sc\u043Eut", [SCOUT]), [{ kind: "text", text: "@Sc\u043Eut" }]);
  // The longest name wins: @Ana Reyes over @Ana.
  const ana = { kind: "person", name: "Ana" } as const;
  assertEquals(messageParts("@Ana Reyes", [ana, ANA_R]).map((part) => part.kind), ["mention"]);
  // A name of nothing is never matched, and a prototype word is only a name.
  assertEquals(messageParts("@", [{ kind: "person", name: "" }]), [{ kind: "text", text: "@" }]);
  const proto = { kind: "person", name: "__proto__" } as const;
  assertEquals(messageParts("@__proto__", [proto])[0]?.kind, "mention");
});

Deno.test("message parts: web and mail addresses are links, sentence ends are not", () => {
  assertEquals(messageParts("See https://example.com/a?b=1.", []), [
    { kind: "text", text: "See " },
    { kind: "link", text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
    { kind: "text", text: "." },
  ]);
  assertEquals(messageParts("(www.example.com)", []), [
    { kind: "text", text: "(" },
    { kind: "link", text: "www.example.com", href: "https://www.example.com/" },
    { kind: "text", text: ")" },
  ]);
  // A bracket the address opened is kept.
  assertEquals(
    messageParts("https://en.wikipedia.org/wiki/Rust_(programming_language)", [])[0],
    {
      kind: "link",
      text: "https://en.wikipedia.org/wiki/Rust_(programming_language)",
      href: "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    },
  );
  assertEquals(messageParts("mailto:ana@example.com", [])[0]?.kind, "link");
});

Deno.test("message parts: hostile: other schemes, markup and a mention inside an address", () => {
  // javascript:, data: and file: are never links, and markup is only text.
  for (
    const text of [
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "file:///C:/x",
      "<a href=x>y</a>",
    ]
  ) {
    assertEquals(messageParts(text, []), [{ kind: "text", text }], text);
  }
  // A host in other scripts is linked by its punycode, so the look-alike shows.
  const parts = messageParts("https://\u0430pple.com", []);
  assertEquals(parts[0]?.kind, "link");
  assertEquals(parts[0]?.kind === "link" && parts[0].href.includes("xn--"), true);
  // A mention inside an address is part of the address.
  assertEquals(
    messageParts("https://example.com/@Scout", [SCOUT]).map((part) => part.kind),
    ["link"],
  );
  // Direction overrides inside an address end it as no link.
  assertEquals(
    messageParts("https://exa\u202Emple.com", []).every((part) => part.kind !== "link"),
    true,
  );
  // A long message with many addresses and mentions is read whole.
  const long = "@Scout https://example.com ".repeat(2000);
  const many = messageParts(long, [SCOUT]);
  assertEquals(many.filter((part) => part.kind === "link").length, 2000);
  assertEquals(many.filter((part) => part.kind === "mention").length, 2000);
  assertEquals(many.map((part) => part.kind === "mention" ? "@Scout" : part.text).join(""), long);
});

Deno.test("layout tokens: a comment card leaves the room its tokens say", () => {
  assertEquals(CARD_SIZE, {
    width: SIZE["comment-card-width"],
    height: SIZE["comment-card-max-height"],
  });
  assertEquals(CARD_SIZE, { width: 320, height: 360 });
  const viewport = { width: 1280, height: 720 };
  // A pin near the right edge opens its card to the left; near the bottom, above.
  assertEquals(cardSide({ x: 1280 - CARD_SIZE.width, y: 100 }, viewport).horizontal, "left");
  assertEquals(cardSide({ x: 100, y: 720 - CARD_SIZE.height + 1 }, viewport).vertical, "above");
  assertEquals(cardSide({ x: 100, y: 100 }, viewport), { horizontal: "right", vertical: "below" });
  // Where there is no room either way, the card stays to the right and below.
  assertEquals(cardSide({ x: 10, y: 10 }, { width: 100, height: 100 }), {
    horizontal: "right",
    vertical: "below",
  });
  for (const hostile of [Number.NaN, Number.POSITIVE_INFINITY, -1e9]) {
    const side = cardSide({ x: hostile, y: hostile }, viewport);
    assert(side.horizontal === "right" || side.horizontal === "left", String(hostile));
  }
});

Deno.test("comment model: an emoji is written at the caret and the caret goes after it", () => {
  const party = "\u{1F389}";
  assertEquals(insertAtCaret("Shipped ", 8, party), { text: `Shipped ${party}`, caret: 10 });
  assertEquals(insertAtCaret("Shipped it", 7, party), { text: `Shipped${party} it`, caret: 9 });
  assertEquals(insertAtCaret("", 0, party), { text: party, caret: 2 });
  // A caret outside the text, or no number, is taken at the nearest end.
  assertEquals(insertAtCaret("ab", -5, party)?.text, `${party}ab`);
  assertEquals(insertAtCaret("ab", 99, party)?.text, `ab${party}`);
  assertEquals(insertAtCaret("ab", Number.NaN, party)?.text, `ab${party}`);
  assertEquals(insertAtCaret("ab", 1.9, party)?.text, `a${party}b`);
});

Deno.test("comment model: an emoji that would pass the limit is refused whole, never cut", () => {
  const full = "x".repeat(MAX_COMMENT_TEXT);
  assertEquals(insertAtCaret(full, 5, "\u{1F389}"), null);
  const almost = "x".repeat(MAX_COMMENT_TEXT - 1);
  assertEquals(insertAtCaret(almost, 5, "\u{1F389}"), null);
  const room = "x".repeat(MAX_COMMENT_TEXT - 2);
  assertEquals(insertAtCaret(room, 5, "\u{1F389}")?.text.length, MAX_COMMENT_TEXT);
  // Prototype words are only text.
  assertEquals(insertAtCaret("__proto__", 2, "constructor")?.text, "__constructorproto__");
});
