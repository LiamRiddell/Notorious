/**
 * @module
 * Reactions in the protocol (#232, ADR-0184): an emoji is exactly one emoji (a skin tone, a joined
 * family, a flag, a keycap and a tagged flag are one; a letter, two side by side, one with a mark
 * stacked on it, text around it and a broken character are not); the `react` edit carries a block,
 * an emoji and on or off and nothing else, so no edit can name who reacted; a block read back lists
 * its reactions within the limits. Hostile: prototype words, direction overrides, zero-width
 * characters, digits from other scripts, markup, and lists past the limits.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  BLOCK_REACTIONS,
  hasReacted,
  isReactionEmoji,
  MAX_BLOCK_REACTIONS,
  MAX_NAME,
  MAX_REACTION_EMOJI,
  MAX_REACTORS,
  parseClientMessage,
  type Reaction,
  type Reactor,
  reactorsLabel,
  reactorsOf,
  readServerMessage,
  sameReactor,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000KCK";
const THUMBS_UP = "\u{1F44D}";
const FAMILY = "\u{1F468}‍\u{1F469}‍\u{1F467}";

/**
 * Whether a raw command carrying `operation` is read.
 */
function commandReads(operation: unknown): boolean {
  return parseClientMessage({
    type: "command",
    id: 1,
    board: BOARD,
    operations: [operation],
    note: null,
  }).ok;
}

/**
 * A block as a read returns it, with `fields` over its defaults.
 */
function blockView(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    id: "b1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "V",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * Whether a read answer holding `block` is read.
 */
function viewReads(block: unknown): boolean {
  return readServerMessage({
    type: "blocks",
    id: 1,
    board: BOARD,
    seq: 0,
    blocks: [block],
    connectors: [],
  }).ok;
}

/**
 * `count` people named Person 0, Person 1 and so on.
 */
function people(count: number): Reactor[] {
  return Array.from({ length: count }, (_, at) => ({ kind: "person", name: `Person ${at}` }));
}

Deno.test("reaction emoji: one emoji of any shape is read", () => {
  const one = [
    THUMBS_UP,
    "\u2764\uFE0F",
    "\u{1F44D}\u{1F3FD}",
    FAMILY,
    "\u{1F9D1}\u{1F3FD}‍\u{1F4BB}",
    "\u{1F1EC}\u{1F1E7}",
    "1️⃣",
    "#️⃣",
    "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
    "\u2B50",
  ];
  for (const emoji of one) assert(isReactionEmoji(emoji), `${[...emoji].length} code points`);
});

Deno.test("reaction emoji: anything that is not exactly one emoji is refused", () => {
  // Empty, blank, text, digits, doubled emoji, markup and invisible characters are no emoji.
  const refused: unknown[] = [
    "",
    " ",
    "a",
    "1",
    "#",
    "ab",
    `${THUMBS_UP}${THUMBS_UP}`,
    `${THUMBS_UP} `,
    ` ${THUMBS_UP}`,
    `${THUMBS_UP}a`,
    `${THUMBS_UP}́`,
    `${THUMBS_UP}​`,
    `​${THUMBS_UP}`,
    `‮${THUMBS_UP}`,
    `${THUMBS_UP}‍`,
    `‍${THUMBS_UP}`,
    `${THUMBS_UP}‍‍${THUMBS_UP}`,
    `${THUMBS_UP}︎`,
    `${THUMBS_UP}\uD83D`,
    "\uD83D",
    "\uDC4D",
    "\u{1F1EC}",
    "\u{1F1EC}\u{1F1E7}\u{1F1EC}",
    "١️⃣",
    "б",
    "<script>",
    "<b>",
    "\u{1F3F4}\u{E0067}",
    "x".repeat(MAX_REACTION_EMOJI + 1),
    FAMILY.repeat(3),
    null,
    undefined,
    42,
    {},
    [THUMBS_UP],
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  for (const value of refused) {
    assertEquals(isReactionEmoji(value), false, JSON.stringify(value));
  }
  for (const value of VALUE_EDGES) assertEquals(isReactionEmoji(value), false);
});

Deno.test("reactions protocol: the react edit carries a block, an emoji and on or off, nothing else", () => {
  assert(commandReads({ action: "react", id: "b1", emoji: THUMBS_UP, on: true }));
  assert(commandReads({ action: "react", id: "b1", emoji: FAMILY, on: false }));
  const refused: unknown[] = [
    { action: "react", id: "b1", emoji: THUMBS_UP },
    { action: "react", id: "b1", on: true },
    { action: "react", emoji: THUMBS_UP, on: true },
    { action: "react", id: "b1", emoji: THUMBS_UP, on: "true" },
    { action: "react", id: "b1", emoji: "a", on: true },
    { action: "react", id: "b1", emoji: `${THUMBS_UP}${THUMBS_UP}`, on: true },
    // A spoofed author is not a field of the edit: the server names the reactor from the session.
    { action: "react", id: "b1", emoji: THUMBS_UP, on: true, by: { kind: "person", name: "Ana" } },
    { action: "react", id: "b1", emoji: THUMBS_UP, on: true, name: "Ana" },
    { action: "react", id: "b1", emoji: THUMBS_UP, on: true, reactor: "Ana" },
    { action: "react", id: "../b1", emoji: THUMBS_UP, on: true },
    { action: "React", id: "b1", emoji: THUMBS_UP, on: true },
  ];
  for (const operation of refused) {
    assertEquals(commandReads(operation), false, JSON.stringify(operation));
  }
  for (const word of PROTOTYPE_WORDS) {
    assert(commandReads({ action: "react", id: word, emoji: THUMBS_UP, on: true }), word);
    assertEquals(commandReads({ action: "react", id: "b1", emoji: word, on: true }), false, word);
  }
});

Deno.test("reactions protocol: a block read back lists its reactions within the limits", () => {
  // A view with reactions reads while each limit holds, and no longer when one is passed.
  const ana: Reactor = { kind: "person", name: "Ana" };
  const bot: Reactor = { kind: "agent", name: "Research agent" };
  assert(viewReads(blockView({})), "none is fine");
  assert(viewReads(blockView({ reactions: [{ emoji: THUMBS_UP, by: [ana, bot] }] })));
  const tooMany = Array.from(
    { length: MAX_BLOCK_REACTIONS + 1 },
    (_, at) => ({ emoji: String.fromCodePoint(0x1F600 + at), by: [ana] }),
  );
  const refused = [
    { reactions: "yes" },
    { reactions: [{ emoji: "a", by: [ana] }] },
    { reactions: [{ emoji: THUMBS_UP, by: [] }] },
    { reactions: [{ emoji: THUMBS_UP, by: people(MAX_REACTORS + 1) }] },
    { reactions: [{ emoji: THUMBS_UP, by: [{ kind: "robot", name: "Ana" }] }] },
    { reactions: [{ emoji: THUMBS_UP, by: [{ kind: "person", name: "x".repeat(MAX_NAME + 1) }] }] },
    { reactions: [{ emoji: THUMBS_UP, by: [ana], extra: 1 }] },
    { reactions: [{ emoji: THUMBS_UP }] },
    { reactions: tooMany },
  ];
  for (const fields of refused) {
    assertEquals(viewReads(blockView(fields)), false, JSON.stringify(fields).slice(0, 120));
  }
  assert(
    viewReads(blockView({ reactions: tooMany.slice(0, MAX_BLOCK_REACTIONS) })),
    "the most emoji a block holds",
  );
  assert(
    viewReads(blockView({ reactions: [{ emoji: THUMBS_UP, by: people(MAX_REACTORS) }] })),
    "the most people one emoji lists",
  );
});

Deno.test("reactions: reading who reacted, by kind and name", () => {
  const reactions: Reaction[] = [{
    emoji: THUMBS_UP,
    by: [{ kind: "person", name: "Ana" }, { kind: "agent", name: "Ana" }],
  }];
  assert(hasReacted(reactions, THUMBS_UP, { kind: "person", name: "Ana" }));
  assert(hasReacted(reactions, THUMBS_UP, { kind: "agent", name: "Ana" }));
  assertEquals(hasReacted(reactions, THUMBS_UP, { kind: "person", name: "ana" }), false);
  assertEquals(hasReacted(reactions, "\u2B50", { kind: "person", name: "Ana" }), false);
  assertEquals(hasReacted(undefined, THUMBS_UP, { kind: "person", name: "Ana" }), false);
  assertEquals(reactorsOf(reactions, THUMBS_UP).length, 2);
  assertEquals(reactorsOf(reactions, "\u2B50"), []);
  assertEquals(reactorsOf(undefined, THUMBS_UP), []);
  assert(sameReactor({ kind: "person", name: "Ana" }, { kind: "person", name: "Ana" }));
  assertEquals(sameReactor({ kind: "person", name: "Ana" }, { kind: "agent", name: "Ana" }), false);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(hasReacted(reactions, word, { kind: "person", name: word }), false, word);
  }
});

Deno.test("reactions: the hover lists the first names, marks agents and counts the rest", () => {
  assertEquals(reactorsLabel([]), "");
  assertEquals(reactorsLabel([{ kind: "person", name: "Ana" }]), "Ana");
  assertEquals(
    reactorsLabel([{ kind: "person", name: "Ana" }, { kind: "agent", name: "Scout" }]),
    "Ana, Scout (agent)",
  );
  assertEquals(reactorsLabel(people(12)).endsWith("and 2 more"), true);
  assertEquals(reactorsLabel(people(10)).includes("more"), false);
  assertEquals(reactorsLabel(people(5), 2), "Person 0, Person 1 and 3 more");
  assertEquals(reactorsLabel(people(3), 0), "Person 0 and 2 more", "at least one name");
  assertEquals(reactorsLabel(people(3), Number.NaN), "Person 0, Person 1, Person 2");
  assertEquals(reactorsLabel(people(3), -4), "Person 0 and 2 more");
});

Deno.test("reactions: the list schema reads the empty list and refuses a list of non-lists", () => {
  assert(check(BLOCK_REACTIONS, []).ok);
  assertEquals(check(BLOCK_REACTIONS, [[]]).ok, false);
  assertEquals(check(BLOCK_REACTIONS, null).ok, false);
});

Deno.test("carried reactions: an add edit may carry reactions and the block they were copied from (#894)", () => {
  const block = { id: "b1", kind: "sticky", x: 0, y: 0, w: 100, h: 100 };
  const reactions = [{ emoji: "\u{1F44D}", by: [{ kind: "person", name: "Ana" }] }];
  assert(commandReads({ action: "add", block }));
  assert(commandReads({ action: "add", block: { ...block, reactions, reactionsOf: "b0" } }));
  assert(commandReads({ action: "add", block: { ...block, reactions: [] } }));
});

Deno.test("carried reactions: hostile: lists past the limits, bad reactors and bad ids are refused", () => {
  const block = { id: "b1", kind: "sticky", x: 0, y: 0, w: 100, h: 100 };
  const one = { emoji: "\u{1F44D}", by: [{ kind: "person", name: "Ana" }] };
  const refused: Record<string, unknown>[] = [
    { reactions: Array.from({ length: MAX_BLOCK_REACTIONS + 1 }, () => one) },
    { reactions: [{ ...one, by: [] }] },
    { reactions: [{ ...one, by: [{ kind: "robot", name: "x" }] }] },
    { reactions: [{ ...one, emoji: "ab" }] },
    { reactions: "x" },
    { reactions: [one], reactionsOf: "not an id" },
    { reactions: [one], reactionsOf: 5 },
  ];
  for (const extra of refused) {
    assertEquals(commandReads({ action: "add", block: { ...block, ...extra } }), false);
  }
  // Prototype words fit the id pattern or are refused whole; neither reads as another shape.
  for (const word of PROTOTYPE_WORDS) {
    commandReads({ action: "add", block: { ...block, reactions: [one], reactionsOf: word } });
  }
});
