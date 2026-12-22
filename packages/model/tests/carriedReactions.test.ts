/**
 * @module
 * A copy carries a block's reactions (#894, ADR-0184), and the board decides which are written. A
 * fragment names who reacted; `copyOperations` puts them in the add edit with the id the copy was
 * made from; `Board.carryReactions` writes a reactor only when it is the writer or when the block
 * copied from holds the same reaction, so no edit makes someone react. Also `readReactions` (the
 * lenient reader of an exported file's claims) and the fragment's limit on reactors. Hostile:
 * forged reactors, prototype words as names and ids, a fragment of millions of names, entries past
 * the limits, a source that is the block itself or is missing, and a block that already has
 * reactions.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, fragmentOf, plainFragmentSource, readReactions } from "../module.ts";
import {
  copyOperations,
  FRAGMENT_VERSION,
  MAX_FRAGMENT_REACTORS,
  readFragment,
  withCarriedReactions,
} from "../fragment.ts";
import {
  MAX_BLOCK_REACTIONS,
  MAX_REACTORS,
  type Reaction,
  type Reactor,
} from "@notorious/protocol";

const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";
const PARTY = "\u{1F389}";
const ANA: Reactor = { kind: "person", name: "Ana" };
const BO: Reactor = { kind: "person", name: "Bo" };
const SCOUT: Reactor = { kind: "agent", name: "Scout" };

/**
 * A board with a sticky s1 that Ana and Bo reacted to with a thumbs up and Scout with a heart.
 */
function reactedBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.setReaction("s1", THUMBS_UP, ANA, true);
  board.setReaction("s1", THUMBS_UP, BO, true);
  board.setReaction("s1", HEART, SCOUT, true);
  board.commit();
  return board;
}

/**
 * Who reacted with `emoji` on block `id`, as `kind:name`, in the board's order.
 */
function who(board: Board, id: string, emoji: string): string[] {
  const found = board.block(id)?.reactions?.find((one) => one.emoji === emoji);
  return (found?.by ?? []).map((one) => `${one.kind}:${one.name}`);
}

/**
 * A new sticky `id` on `board` carrying `wanted`, as a copy writes it, on behalf of `writer`.
 */
function copied(
  board: Board,
  id: string,
  wanted: unknown,
  writer: Reactor,
  source?: string,
): number {
  board.addBlock({ id, kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  // The edit's values come from outside, so the call is made as JavaScript would make it.
  return Reflect.apply(board.carryReactions, board, [id, wanted, writer, source]);
}

Deno.test("carryReactions: the block copied from vouches for its reactors, whoever copies", () => {
  const board = reactedBoard();
  const original = board.block("s1")?.reactions ?? [];
  // Bo copies the sticky: Ana's, Bo's and Scout's reactions come with the copy.
  assertEquals(copied(board, "s2", original, BO, "s1"), 3);
  assertEquals(board.block("s2")?.reactions, original);
});

Deno.test("carryReactions: without a source only the writer's own are written", () => {
  const board = reactedBoard();
  const original = board.block("s1")?.reactions ?? [];
  assertEquals(copied(board, "s2", original, BO), 1);
  assertEquals(who(board, "s2", THUMBS_UP), ["person:Bo"]);
  assertEquals(who(board, "s2", HEART), []);
});

Deno.test("carryReactions: a reactor the source does not hold is not written, however it is named", () => {
  const board = reactedBoard();
  // Bo claims Ana and Scout reacted with a party popper, and Scout with a thumbs up, which the
  // source does not hold; only Bo's own claim and the real thumbs up of Ana stand.
  const forged: Reaction[] = [
    { emoji: PARTY, by: [ANA, SCOUT, BO] },
    { emoji: THUMBS_UP, by: [ANA, SCOUT] },
  ];
  assertEquals(copied(board, "s2", forged, BO, "s1"), 2);
  assertEquals(who(board, "s2", PARTY), ["person:Bo"]);
  assertEquals(who(board, "s2", THUMBS_UP), ["person:Ana"]);
});

Deno.test("carryReactions: the writer's kind matters, an agent named like a person is another reactor", () => {
  const board = reactedBoard();
  const twin: Reactor = { kind: "agent", name: "Ana" };
  assertEquals(copied(board, "s2", [{ emoji: THUMBS_UP, by: [ANA] }], twin), 0);
  assertEquals(board.block("s2")?.reactions, undefined);
});

Deno.test("carryReactions: a source that is the block itself, missing or not an id vouches for none", () => {
  const board = reactedBoard();
  const original = board.block("s1")?.reactions ?? [];
  assertEquals(copied(board, "s2", original, BO, "s2"), 1, "only Bo's own");
  assertEquals(copied(board, "s3", original, BO, "nowhere"), 1);
  assertEquals(copied(board, "s4", original, BO, ""), 1);
  assertEquals(copied(board, "s5", original, BO, "x".repeat(200)), 1);
});

Deno.test("carryReactions: only a block just added is carried to, never one that has reactions", () => {
  const board = reactedBoard();
  const original = board.block("s1")?.reactions ?? [];
  board.addBlock({ id: "s2", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  board.setReaction("s2", PARTY, BO, true);
  assertEquals(board.carryReactions("s2", original, BO, "s1"), 0);
  assertEquals(who(board, "s2", PARTY), ["person:Bo"]);
  assertEquals(who(board, "s2", THUMBS_UP), []);
  assertEquals(board.carryReactions("nowhere", original, BO, "s1"), 0);
  assertEquals(board.carryReactions("", original, BO, "s1"), 0);
});

Deno.test("carryReactions: a writer that is no reactor writes nothing, with a source or without", () => {
  const board = reactedBoard();
  const original = board.block("s1")?.reactions ?? [];
  const nobody: Reactor = { kind: "person", name: "" };
  // A writer with no name has no reaction of its own to carry.
  assertEquals(copied(board, "s2", original, nobody), 0);
  // A writer that is no reactor at all is refused before any source is read.
  assertEquals(copied(board, "s3", original, Reflect.apply(Object, null, [5]), "s1"), 0);
  assertEquals(copied(board, "s4", original, Reflect.apply(Object, null, [null]), "s1"), 0);
  assertEquals(board.block("s3")?.reactions, undefined);
});

Deno.test("carryReactions: entries that are no emoji or no reactor are left out, nothing throws", () => {
  const board = reactedBoard();
  const hostile = [
    { emoji: "", by: [BO] },
    { emoji: "abc", by: [BO] },
    { emoji: `${THUMBS_UP}${THUMBS_UP}`, by: [BO] },
    { emoji: PARTY, by: [{ kind: "robot", name: "Bo" }, { kind: "person", name: "" }, BO] },
  ];
  assertEquals(
    copied(board, "s2", hostile, BO, "s1"),
    1,
  );
  assertEquals(who(board, "s2", PARTY), ["person:Bo"]);
});

Deno.test("carryReactions: the limits hold, 20 emoji and 100 reactors under one", () => {
  const board = Board.create();
  board.addBlock({ id: "src", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  const writer: Reactor = { kind: "person", name: "Writer" };
  // Twenty-five emoji and 150 reactors under the first; the board reads the first twenty, but
  // a hostile edit may name more than the board would ever hold.
  const emoji = Array.from({ length: 25 }, (_, at) => String.fromCodePoint(0x1F600 + at));
  const wanted: Reaction[] = emoji.map((one, at) => ({
    emoji: one,
    by: at === 0
      ? Array.from({ length: 150 }, (_, who) => ({ kind: "person" as const, name: `P${who}` }))
      : [writer],
  }));
  // The writer's own reaction under every emoji, and the first emoji's 150 named reactors, of
  // whom only the writer's is its own and the source holds none.
  assertEquals(copied(board, "dst", wanted, writer), MAX_BLOCK_REACTIONS);
  assertEquals(board.block("dst")?.reactions?.length, MAX_BLOCK_REACTIONS);
  // With a source holding 150 reactors under one emoji, the copy keeps the first 100.
  for (let who = 0; who < MAX_REACTORS; who++) {
    board.setReaction("src", emoji[0] ?? "", { kind: "person", name: `P${who}` }, true);
  }
  assertEquals(
    copied(board, "dst2", wanted, writer, "src"),
    MAX_REACTORS + MAX_BLOCK_REACTIONS - 1,
  );
  assertEquals(board.block("dst2")?.reactions?.[0]?.by.length, MAX_REACTORS);
});

Deno.test("restoreReactions: a block put back holds every reactor it held, within the limits", () => {
  const board = reactedBoard();
  const held = board.block("s1")?.reactions ?? [];
  board.removeBlock("s1");
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  assertEquals(board.restoreReactions("s1", held), 3);
  assertEquals(board.block("s1")?.reactions, held);
  // A block that holds a reaction already, or does not exist, gets none.
  assertEquals(board.restoreReactions("s1", held), 0);
  assertEquals(board.restoreReactions("nowhere", held), 0);
  assertEquals(board.restoreReactions("", held), 0);
  // Hostile entries are left out as in a copy, and the limits hold.
  board.addBlock({ id: "s2", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  const many = Array.from({ length: 30 }, (_, at) => ({
    emoji: String.fromCodePoint(0x1F600 + at),
    by: [ANA],
  }));
  assertEquals(board.restoreReactions("s2", many), MAX_BLOCK_REACTIONS);
  board.addBlock({ id: "s3", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  assertEquals(
    board.restoreReactions("s3", [{ emoji: "no", by: [ANA] }, { emoji: PARTY, by: [] }]),
    0,
  );
});

Deno.test("carryReactions: a copy and its source agree on a replica after a merge", () => {
  const board = reactedBoard();
  const original = board.block("s1")?.reactions ?? [];
  copied(board, "s2", original, BO, "s1");
  board.commit();
  const replica = Board.open(
    (() => {
      const document = board.document;
      return document;
    })(),
  );
  assertEquals(replica.block("s2")?.reactions, board.block("s2")?.reactions);
});

Deno.test("carryReactions: reactors, ids and sources named like inherited properties are data", async () => {
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word));
    for (const word of words) {
      const board = Board.create();
      const reactor: Reactor = { kind: "person", name: word };
      board.addBlock({ id: word, kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
      board.setReaction(word, THUMBS_UP, reactor, true);
      board.commit();
      const original = board.block(word)?.reactions ?? [];
      assertEquals(copied(board, `${word}-copy`, original, ANA, word), 1, word);
      assertEquals(who(board, `${word}-copy`, THUMBS_UP), [`person:${word}`]);
      assertEquals(copied(board, `${word}-own`, original, reactor), 1);
    }
  });
});

Deno.test("withCarriedReactions: the add edit carries the reactions and the id the copy was made from", () => {
  const board = reactedBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1"], null);
  assert(made.ok);
  const [block] = made.fragment.blocks;
  assert(block !== undefined);
  const operations = withCarriedReactions([
    { action: "add", block: { id: "copy", kind: "sticky", x: 0, y: 0, w: 1, h: 1 } },
    { action: "insert", id: "copy", at: 0, text: "x" },
  ], block);
  const [add, insert] = operations;
  assert(add?.action === "add");
  assertEquals(add.block.reactionsOf, "s1");
  assertEquals(add.block.reactions, block.reactions);
  assertEquals(insert, { action: "insert", id: "copy", at: 0, text: "x" });
  // The edit holds its own copy of the reactions, so a later change to one cannot reach the other.
  assert(add.block.reactions !== block.reactions);
});

Deno.test("withCarriedReactions: a block with no reactions leaves the edits as they are", () => {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1"], null);
  assert(made.ok);
  const [block] = made.fragment.blocks;
  assert(block !== undefined);
  const add = {
    action: "add" as const,
    block: { id: "c", kind: "sticky" as const, x: 0, y: 0, w: 1, h: 1 },
  };
  assertEquals(withCarriedReactions([add], block), [add]);
  assertEquals(withCarriedReactions([], block), []);
});

Deno.test("copyOperations: every copied block carries its reactions and its original's id, and none is a field of the block", () => {
  // A sticky with reactions and a note with none are copied; only the sticky carries any.
  const board = reactedBoard();
  board.addBlock({ id: "n1", kind: "note", x: 400, y: 0, w: 300, h: 200 });
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], []),
    ["s1", "n1"],
    null,
  );
  assert(made.ok);
  let next = 0;
  const plan = copyOperations(made.fragment, {
    dx: 50,
    dy: 0,
    frameFor: () => null,
    newId: () => `copy${next++}`,
  });
  assert(plan.ok);
  const adds = plan.operations.flatMap((operation) =>
    operation.action === "add" ? [operation.block] : []
  );
  assertEquals(adds.length, 2);
  const sticky = adds.find((block) => block.kind === "sticky");
  const note = adds.find((block) => block.kind === "note");
  assertEquals(sticky?.reactionsOf, "s1");
  assertEquals(sticky?.reactions?.length, 2);
  assertEquals(note?.reactionsOf, undefined);
  assertEquals(note?.reactions, undefined);
});

Deno.test("fragment: reactions travel in the current version and a fragment without them reads with none", () => {
  const board = reactedBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1"], null);
  assert(made.ok);
  assertEquals(made.fragment.version, FRAGMENT_VERSION);
  assertEquals(made.fragment.blocks[0]?.reactions, board.block("s1")?.reactions);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals(read.fragment.blocks[0]?.reactions, board.block("s1")?.reactions);
  // A fragment whose blocks hold no reactions reads with none.
  const older = readFragment({
    ...made.fragment,
    blocks: made.fragment.blocks.map(({ reactions: _reactions, ...block }) => block),
  });
  assert(older.ok);
  assertEquals(older.fragment.blocks[0]?.reactions, undefined);
});

Deno.test("fragment: a reaction the shape does not allow is refused by name, and nothing is read as one", () => {
  const board = reactedBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1"], null);
  assert(made.ok);
  const block = made.fragment.blocks[0];
  assert(block !== undefined);
  const refusals: unknown[] = [
    [{ emoji: "no", by: [ANA] }],
    [{ emoji: THUMBS_UP, by: [] }],
    [{ emoji: THUMBS_UP, by: [{ kind: "robot", name: "x" }] }],
    [{ emoji: THUMBS_UP, by: [ANA], extra: true }],
    "reactions",
    { emoji: THUMBS_UP },
    Array.from({ length: MAX_BLOCK_REACTIONS + 1 }, () => ({ emoji: THUMBS_UP, by: [ANA] })),
    [{
      emoji: THUMBS_UP,
      by: Array.from({ length: MAX_REACTORS + 1 }, () => ANA),
    }],
  ];
  for (const reactions of refusals) {
    const read = readFragment({ ...made.fragment, blocks: [{ ...block, reactions }] });
    assertEquals(read.ok, false, JSON.stringify(reactions));
  }
});

Deno.test("fragment: a copy naming more reactors than MAX_FRAGMENT_REACTORS is too large", () => {
  const board = reactedBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s1"], null);
  assert(made.ok);
  const [block] = made.fragment.blocks;
  assert(block !== undefined);
  // Each block lists 20 emoji of 100 reactors: 2,000 names; 51 such blocks pass the limit.
  const full: Reaction[] = Array.from({ length: MAX_BLOCK_REACTIONS }, (_, at) => ({
    emoji: String.fromCodePoint(0x1F600 + at),
    by: Array.from({ length: MAX_REACTORS }, (_, who) => ({
      kind: "person" as const,
      name: `P${who}`,
    })),
  }));
  const blocks = Array.from(
    { length: Math.ceil(MAX_FRAGMENT_REACTORS / (MAX_BLOCK_REACTIONS * MAX_REACTORS)) + 1 },
    (_, at) => ({ ...block, id: `b${at}`, reactions: full }),
  );
  const read = readFragment({ ...made.fragment, blocks });
  assert(!read.ok);
  assertEquals(read.code, "too_large");
  // Half as many blocks fit.
  const fits = readFragment({ ...made.fragment, blocks: blocks.slice(0, 20) });
  assert(fits.ok);
});

Deno.test("readReactions: an exported file's claims read leniently, sorted, deduplicated and bounded", () => {
  assertEquals(readReactions(undefined), []);
  assertEquals(readReactions(null), []);
  assertEquals(readReactions("reactions"), []);
  assertEquals(readReactions({ emoji: THUMBS_UP }), []);
  const read = readReactions([
    { emoji: HEART, count: 99, by: [{ kind: "agent", name: "Scout" }] },
    { emoji: THUMBS_UP, by: [BO, ANA, ANA, { kind: "person", name: "" }, "Cy", null] },
    { emoji: THUMBS_UP, by: [SCOUT] },
    { emoji: "no", by: [ANA] },
    { emoji: PARTY },
    { emoji: PARTY, by: "Ana" },
    7,
    null,
  ]);
  // Reactors are listed by kind, then name, as the board lists them.
  assertEquals(read, [
    { emoji: HEART, by: [SCOUT] },
    { emoji: THUMBS_UP, by: [SCOUT, ANA, BO] },
  ]);
});

Deno.test("readReactions: past the limits the first emoji and reactors are kept, and a huge list is bounded", () => {
  const emoji = Array.from({ length: 30 }, (_, at) => String.fromCodePoint(0x1F600 + at));
  const many = readReactions(emoji.map((one) => ({ emoji: one, by: [ANA] })));
  assertEquals(many.length, MAX_BLOCK_REACTIONS);
  const crowd = readReactions([{
    emoji: THUMBS_UP,
    by: Array.from({ length: 500 }, (_, at) => ({ kind: "person", name: `P${at}` })),
  }]);
  assertEquals(crowd[0]?.by.length, MAX_REACTORS);
  const started = performance.now();
  readReactions(Array.from({ length: 100_000 }, () => ({ emoji: THUMBS_UP, by: [ANA] })));
  assertFasterThan(
    performance.now() - started,
    1_000,
    "a hundred thousand entries read in under a second",
  );
});

Deno.test("readReactions: names and look-alikes are data, and Object.prototype is untouched", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const read = readReactions([{ emoji: THUMBS_UP, by: [{ kind: "person", name: word }] }]);
      assertEquals(read[0]?.by[0]?.name, word);
    }
    // Inherited fields are not entries' fields.
    const inherited = Object.create({ emoji: THUMBS_UP, by: [ANA] });
    assertEquals(readReactions([inherited]), []);
    const lookAlike = readReactions([{ emoji: "\u{1D7CE}", by: [ANA] }, {
      emoji: `${THUMBS_UP}​`,
      by: [ANA],
    }]);
    assertEquals(lookAlike, []);
  });
});
