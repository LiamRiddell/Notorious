/**
 * @module
 * Reactions on a board (#232, ADR-0184): each reactor's own key on the block, so two people
 * reacting at once both keep theirs and a person taking theirs back touches no one else's; the
 * limits (20 emoji, 100 reactors under one) and the refusals by name; reading in one stable order
 * on every replica; copies that carry none; the three exports; a board from schema 23 that opens
 * unchanged; and the lock rule that lets a locked block take a reaction. Hostile: prototype words
 * as names and ids, look-alike and hidden characters, keys a merge or a hostile document stored
 * badly, and 15 people at once.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  Board,
  BoardError,
  boardToCsv,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  type ExportBoard,
  fragmentOf,
  importJsonCanvas,
  lockedTarget,
  parseReactionKey,
  plainFragmentSource,
  REACTION_KEY_PREFIX,
  reactionCounts,
  reactionKey,
  reactionLine,
  storedReactionsOf,
  withReactions,
} from "../module.ts";
import {
  MAX_BLOCK_REACTIONS,
  MAX_REACTORS,
  type Reaction,
  type Reactor,
} from "@notorious/protocol";

const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";
const PARTY = "\u{1F389}";
const FAMILY = "\u{1F468}‍\u{1F469}‍\u{1F467}";
const ANA: Reactor = { kind: "person", name: "Ana" };
const BO: Reactor = { kind: "person", name: "Bo" };
const SCOUT: Reactor = { kind: "agent", name: "Scout" };

/**
 * A board with a sticky s1, a note n1 and a frame f1.
 */
function boardWithBlocks(): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "n1", kind: "note", x: 300, y: 0, w: 320, h: 180 });
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 400, w: 600, h: 300 });
  board.commit();
  return board;
}

/**
 * The problem a board edit is refused with.
 */
function refusal(run: () => void): string {
  try {
    run();
  } catch (error) {
    if (error instanceof BoardError) return error.problem;
    throw error;
  }
  return "allowed";
}

/**
 * The reactions block `id` reads as, as `emoji:name,name` text per emoji.
 */
function summary(board: Board, id = "s1"): string[] {
  return (board.block(id)?.reactions ?? []).map((reaction) =>
    `${reaction.emoji}:${reaction.by.map((who) => who.name).join(",")}`
  );
}

/**
 * Copies of `base` as separate replicas, one for each of `count`.
 */
function replicasOf(base: Board, count: number): Board[] {
  return Array.from({ length: count }, () => {
    const copy = CrdtDocument.create();
    copy.import(base.document.exportSince(null));
    return Board.open(copy);
  });
}

/**
 * Every replica imports every other's changes.
 */
function mergeAll(boards: readonly Board[]): void {
  for (const target of boards) {
    for (const source of boards) {
      if (source !== target) target.document.import(source.document.exportSince(null));
    }
  }
}

Deno.test("reaction keys: a reactor's own key, whose name may hold dots and spaces", () => {
  for (const name of ["Ana", "Dr. A. B", "a.b.c", "  spaced  ", "x".repeat(80), "__proto__"]) {
    const key = reactionKey({ kind: "agent", name }, FAMILY);
    assert(key.startsWith(REACTION_KEY_PREFIX));
    assertEquals(parseReactionKey(key), { emoji: FAMILY, reactor: { kind: "agent", name } });
  }
  assertEquals(
    reactionKey(ANA, THUMBS_UP) === reactionKey({ kind: "agent", name: "Ana" }, THUMBS_UP),
    false,
    "a person and an agent of one name are two reactors",
  );
});

Deno.test("reaction keys: a key that is no reaction reads as none", () => {
  const bad = [
    "",
    "reaction.",
    "reaction.person",
    "reaction.person.",
    `reaction.person.${THUMBS_UP}`,
    `reaction.person.${THUMBS_UP}.`,
    `reaction.robot.${THUMBS_UP}.Ana`,
    `reaction.Person.${THUMBS_UP}.Ana`,
    "reaction.person.a.Ana",
    `reaction.person.${THUMBS_UP}${THUMBS_UP}.Ana`,
    `reaction.person.${THUMBS_UP}́.Ana`,
    `reaction.person.​${THUMBS_UP}.Ana`,
    `reaction.person.${THUMBS_UP}.${"x".repeat(81)}`,
    `tag.${THUMBS_UP}`,
    `reactions.person.${THUMBS_UP}.Ana`,
    ...PROTOTYPE_WORDS,
    ...PROTOTYPE_WORDS.map((word) => `reaction.${word}`),
  ];
  for (const key of bad) assertEquals(parseReactionKey(key), undefined, JSON.stringify(key));
});

Deno.test("reactions read: valid keys set to true, grouped, in one order", () => {
  const stored: Record<string, unknown> = {
    kind: "sticky",
    [reactionKey(BO, THUMBS_UP)]: true,
    [reactionKey(ANA, THUMBS_UP)]: true,
    [reactionKey(SCOUT, THUMBS_UP)]: true,
    [reactionKey(ANA, HEART)]: true,
    [reactionKey(ANA, PARTY)]: false,
    [reactionKey(BO, PARTY)]: "true",
    [reactionKey(BO, FAMILY)]: 1,
    "reaction.person.nope.Ana": true,
  };
  const reactions = storedReactionsOf(stored);
  assertEquals(reactions.map((reaction) => reaction.emoji), [HEART, THUMBS_UP]);
  assertEquals(reactions[1]?.by, [SCOUT, ANA, BO], "an agent sorts before a person");
});

Deno.test("reactions read: by kind then name, so an agent sorts before a person", () => {
  const reactions = storedReactionsOf({
    [reactionKey(ANA, THUMBS_UP)]: true,
    [reactionKey(SCOUT, THUMBS_UP)]: true,
  });
  assertEquals(reactions[0]?.by.map((who) => who.kind), ["agent", "person"]);
});

Deno.test("reactions read: past the limits the first stay, the same on every replica", () => {
  const stored: Record<string, unknown> = {};
  for (let at = 0; at < MAX_BLOCK_REACTIONS + 5; at++) {
    stored[reactionKey(ANA, String.fromCodePoint(0x1F600 + at))] = true;
  }
  const emoji = storedReactionsOf(stored).map((reaction) => reaction.emoji);
  assertEquals(emoji.length, MAX_BLOCK_REACTIONS);
  assertEquals(emoji[0], String.fromCodePoint(0x1F600));
  assertEquals(emoji.at(-1), String.fromCodePoint(0x1F600 + MAX_BLOCK_REACTIONS - 1));
  const crowd: Record<string, unknown> = {};
  for (let at = 0; at < MAX_REACTORS + 7; at++) {
    crowd[reactionKey({ kind: "person", name: `P${String(at).padStart(3, "0")}` }, THUMBS_UP)] =
      true;
  }
  const by = storedReactionsOf(crowd)[0]?.by ?? [];
  assertEquals(by.length, MAX_REACTORS);
  assertEquals([by[0]?.name, by.at(-1)?.name], ["P000", "P099"]);
});

Deno.test("reactions read: a value that is no object, and a block with none, read as none", () => {
  for (const value of [null, undefined, 0, "reaction.", true, [], [THUMBS_UP]]) {
    assertEquals(storedReactionsOf(value), [], String(value));
  }
  const block: { readonly reactions?: readonly Reaction[] } = {};
  assertEquals(withReactions(block, { kind: "sticky" }), block, "the same object when none");
  assertEquals(withReactions(block, { [reactionKey(ANA, THUMBS_UP)]: true }).reactions?.length, 1);
});

Deno.test("reactions: each person adds and takes back only their own", () => {
  const board = boardWithBlocks();
  board.setReaction("s1", THUMBS_UP, ANA, true);
  board.setReaction("s1", THUMBS_UP, BO, true);
  board.setReaction("s1", HEART, ANA, true);
  board.commit();
  assertEquals(summary(board), [`${HEART}:Ana`, `${THUMBS_UP}:Ana,Bo`]);
  board.setReaction("s1", THUMBS_UP, ANA, false);
  assertEquals(summary(board), [`${HEART}:Ana`, `${THUMBS_UP}:Bo`], "Bo's stays");
  board.setReaction("s1", HEART, ANA, false);
  assertEquals(summary(board), [`${THUMBS_UP}:Bo`], "an emoji nobody holds is gone");
  board.setReaction("s1", THUMBS_UP, BO, false);
  assertEquals(board.block("s1")?.reactions, undefined);
  assertEquals(Object.hasOwn(board.block("s1") ?? {}, "reactions"), false);
});

Deno.test("reactions: adding twice counts once, and taking back what is not there changes nothing", () => {
  const board = boardWithBlocks();
  board.setReaction("s1", THUMBS_UP, ANA, true);
  board.commit();
  const changes = board.document.changeCount();
  board.setReaction("s1", THUMBS_UP, ANA, true);
  board.setReaction("s1", PARTY, ANA, false);
  board.setReaction("s1", THUMBS_UP, BO, false);
  board.commit();
  assertEquals(board.document.changeCount(), changes, "nothing was written");
  assertEquals(summary(board), [`${THUMBS_UP}:Ana`]);
});

Deno.test("reactions: every kind of block takes them, and a person and an agent of one name are two", () => {
  const board = boardWithBlocks();
  for (const id of ["s1", "n1", "f1"]) {
    board.setReaction(id, THUMBS_UP, ANA, true);
    board.setReaction(id, THUMBS_UP, { kind: "agent", name: "Ana" }, true);
    assertEquals(board.block(id)?.reactions?.[0]?.by.length, 2, id);
  }
});

Deno.test("reactions: a ZWJ sequence, a flag and a keycap are one emoji each", () => {
  const board = boardWithBlocks();
  for (const emoji of [FAMILY, "\u{1F1EC}\u{1F1E7}", "1️⃣", "\u{1F44D}\u{1F3FD}"]) {
    board.setReaction("s1", emoji, ANA, true);
  }
  assertEquals(board.block("s1")?.reactions?.length, 4);
});

Deno.test("reactions: refusals name the problem and change nothing", () => {
  const board = boardWithBlocks();
  const changes = board.document.changeCount();
  assertEquals(refusal(() => board.setReaction("s1", "a", ANA, true)), "bad_text");
  assertEquals(refusal(() => board.setReaction("s1", "", ANA, true)), "bad_text");
  assertEquals(
    refusal(() => board.setReaction("s1", `${THUMBS_UP}${THUMBS_UP}`, ANA, true)),
    "bad_text",
  );
  assertEquals(refusal(() => board.setReaction("s1", `${THUMBS_UP}​`, ANA, true)), "bad_text");
  assertEquals(refusal(() => board.setReaction("nope", THUMBS_UP, ANA, true)), "missing");
  assertEquals(refusal(() => board.setReaction("../x", THUMBS_UP, ANA, true)), "bad_id");
  const reactor = (value: unknown) => () =>
    Reflect.apply(board.setReaction, board, ["s1", THUMBS_UP, value, true]);
  for (
    const value of [null, undefined, "Ana", { kind: "robot", name: "Ana" }, { kind: "person" }]
  ) {
    assertEquals(refusal(reactor(value)), "bad_id", JSON.stringify(value));
  }
  assertEquals(
    refusal(() => board.setReaction("s1", THUMBS_UP, { kind: "person", name: "" }, true)),
    "allowed",
  );
  assertEquals(board.document.changeCount(), changes);
});

Deno.test("reactions: at most 20 emoji on a block and 100 reactors under one", () => {
  const board = boardWithBlocks();
  for (let at = 0; at < MAX_BLOCK_REACTIONS; at++) {
    board.setReaction("s1", String.fromCodePoint(0x1F600 + at), ANA, true);
  }
  const extra = String.fromCodePoint(0x1F600 + MAX_BLOCK_REACTIONS);
  assertEquals(refusal(() => board.setReaction("s1", extra, ANA, true)), "bad_block");
  // Another person joining an emoji already there is not a new emoji.
  board.setReaction("s1", String.fromCodePoint(0x1F600), BO, true);
  assertEquals(board.block("s1")?.reactions?.length, MAX_BLOCK_REACTIONS);
  // Taking one back makes room.
  board.setReaction("s1", String.fromCodePoint(0x1F601), ANA, false);
  board.setReaction("s1", extra, ANA, true);
  const crowd = boardWithBlocks();
  for (let at = 0; at < MAX_REACTORS; at++) {
    crowd.setReaction("s1", THUMBS_UP, { kind: "person", name: `Person ${at}` }, true);
  }
  assertEquals(
    refusal(() => crowd.setReaction("s1", THUMBS_UP, { kind: "person", name: "One more" }, true)),
    "bad_block",
  );
  crowd.setReaction("s1", THUMBS_UP, { kind: "person", name: "Person 0" }, false);
  crowd.setReaction("s1", THUMBS_UP, { kind: "person", name: "One more" }, true);
  assertEquals(crowd.block("s1")?.reactions?.[0]?.by.length, MAX_REACTORS);
});

Deno.test("reactions: whether someone has reacted, for the undo that puts it back", () => {
  const board = boardWithBlocks();
  board.setReaction("s1", THUMBS_UP, ANA, true);
  assertEquals(board.hasReaction("s1", THUMBS_UP, ANA), true);
  assertEquals(board.hasReaction("s1", THUMBS_UP, BO), false);
  assertEquals(board.hasReaction("s1", HEART, ANA), false);
  assertEquals(board.hasReaction("nope", THUMBS_UP, ANA), undefined);
  assertEquals(board.hasReaction("s1", "a", ANA), undefined);
  assertEquals(
    board.hasReaction("s1", THUMBS_UP, Reflect.apply(Object, undefined, [null])),
    undefined,
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(board.hasReaction(word, THUMBS_UP, ANA), undefined, word);
  }
});

Deno.test("reactions: 15 people reacting at once keep every one, and every replica agrees", () => {
  const base = boardWithBlocks();
  const replicas = replicasOf(base, 15);
  replicas.forEach((replica, at) => {
    replica.setReaction("s1", THUMBS_UP, { kind: "person", name: `Person ${at}` }, true);
    // Everyone also reacts with one shared emoji and one of their own.
    replica.setReaction("s1", PARTY, { kind: "person", name: `Person ${at}` }, true);
    replica.commit();
  });
  mergeAll(replicas);
  const [first, ...rest] = replicas;
  assert(first !== undefined);
  assertEquals(first.block("s1")?.reactions?.map((reaction) => reaction.by.length), [15, 15]);
  for (const replica of rest) {
    assertEquals(replica.block("s1")?.reactions, first.block("s1")?.reactions);
  }
});

Deno.test("reactions: one person taking back while another adds loses neither", () => {
  const base = boardWithBlocks();
  base.setReaction("s1", THUMBS_UP, ANA, true);
  base.commit();
  const [one, two] = replicasOf(base, 2);
  assert(one !== undefined && two !== undefined);
  one.setReaction("s1", THUMBS_UP, ANA, false);
  one.commit();
  two.setReaction("s1", THUMBS_UP, BO, true);
  two.commit();
  mergeAll([one, two]);
  assertEquals(summary(one), [`${THUMBS_UP}:Bo`]);
  assertEquals(summary(two), [`${THUMBS_UP}:Bo`]);
});

Deno.test("reactions: more than the limit stored by a merge reads as the same first ones everywhere", () => {
  const base = boardWithBlocks();
  const replicas = replicasOf(base, 3);
  // Each replica is under the limit alone; together they are over it.
  replicas.forEach((replica, at) => {
    for (let index = 0; index < 8; index++) {
      replica.setReaction("s1", String.fromCodePoint(0x1F600 + at * 8 + index), ANA, true);
    }
    replica.commit();
  });
  mergeAll(replicas);
  const [first, ...rest] = replicas;
  assert(first !== undefined);
  assertEquals(first.block("s1")?.reactions?.length, MAX_BLOCK_REACTIONS);
  for (const replica of rest) {
    assertEquals(replica.block("s1")?.reactions, first.block("s1")?.reactions);
  }
});

Deno.test("reactions: a saved board reads them back, and a copy of the block carries them as data", () => {
  const board = boardWithBlocks();
  board.setReaction("s1", THUMBS_UP, ANA, true);
  board.setReaction("s1", HEART, SCOUT, true);
  board.commit();
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  const reopened = Board.open(document);
  assertEquals(reopened.block("s1")?.reactions, board.block("s1")?.reactions);
  const blocks = [...board.blocks().values()];
  const made = fragmentOf(plainFragmentSource(blocks, []), ["s1"], null);
  assert(made.ok);
  assertEquals(
    made.fragment.blocks[0]?.reactions,
    board.block("s1")?.reactions,
    "a copy names who reacted; a paste decides what is written (#894)",
  );
});

Deno.test("reactions: a locked block takes them, as a comment would", () => {
  assertEquals(lockedTarget({ action: "react", id: "s1", emoji: THUMBS_UP, on: true }), null);
  assertEquals(lockedTarget({ action: "react", id: "s1", emoji: THUMBS_UP, on: false }), null);
});

Deno.test("reactions: hostile names, ids and stored keys are data and change nothing global", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    for (const word of PROTOTYPE_WORDS) {
      board.addBlock({ id: word, kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
      board.setReaction(word, THUMBS_UP, { kind: "person", name: word }, true);
      board.setReaction(word, HEART, { kind: "agent", name: word }, true);
    }
    board.commit();
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(board.block(word)?.reactions?.length, 2, word);
      assertEquals(board.block(word)?.reactions?.[1]?.by[0]?.name, word);
    }
    for (const text of TEXT_EDGES) {
      // Whatever the text is, it is a name or it is refused; it is never run or leaked.
      try {
        board.setReaction(
          PROTOTYPE_WORDS[0] ?? "x",
          THUMBS_UP,
          { kind: "person", name: text },
          true,
        );
      } catch (error) {
        assert(error instanceof BoardError, String(error));
      }
    }
    storedReactionsOf(JSON.parse('{"__proto__":{"x":1},"reaction.person.a.__proto__":true}'));
  });
});

/**
 * An export of a board holding a sticky with reactions and a note with none.
 */
function exportOf(reactions: readonly [string, Reactor][]): ExportBoard {
  const board = boardWithBlocks();
  for (const [emoji, who] of reactions) board.setReaction("s1", emoji, who, true);
  board.commit();
  return {
    name: "Plan",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
}

Deno.test("reactions export: Markdown appends the counts, JSON Canvas names them, CSV has a column", () => {
  const exported = exportOf([[THUMBS_UP, ANA], [THUMBS_UP, BO], [HEART, SCOUT]]);
  const markdown = boardToMarkdown(exported).map((file) => file.text).join("\n");
  assert(markdown.includes(`Reactions: ${HEART} 1, ${THUMBS_UP} 2`), markdown);
  const canvas = JSON.parse(boardToJsonCanvas(exported));
  const node = canvas.nodes.find((one: { id: string }) => one.id === "s1");
  assertEquals(node.notoriousReactions, [
    { emoji: HEART, count: 1, by: [{ kind: "agent", name: "Scout" }] },
    {
      emoji: THUMBS_UP,
      count: 2,
      by: [{ kind: "person", name: "Ana" }, { kind: "person", name: "Bo" }],
    },
  ]);
  assertEquals(
    canvas.nodes.find((one: { id: string }) => one.id === "n1").notoriousReactions,
    undefined,
  );
  const csv = boardToCsv(exported);
  const stickies = csv.find((file) => file.name === "Stickies.csv")?.text ?? "";
  assert(stickies.includes(`"reactions"\r\n`) || stickies.includes(',"reactions"'), stickies);
  assert(stickies.includes(`"${HEART} 1, ${THUMBS_UP} 2"`), stickies);
  const notes = csv.find((file) => file.name === "Notes.csv")?.text ?? "";
  assert(notes.includes('"reactions"') && notes.trimEnd().endsWith(',""'), notes);
});

Deno.test("reactions export: a block with none adds no line, no key and an empty cell", () => {
  const exported = exportOf([]);
  assertEquals(boardToMarkdown(exported).some((file) => file.text.includes("Reactions")), false);
  assertEquals(boardToJsonCanvas(exported).includes("notoriousReactions"), false);
  assertEquals(reactionLine(undefined), "");
  assertEquals(reactionLine([]), "");
  assertEquals(reactionCounts(undefined, ", "), "");
});

Deno.test("reactions export: counts read as text, whatever the names are", () => {
  const reactions: Reaction[] = [{
    emoji: THUMBS_UP,
    by: [{ kind: "person", name: '=HYPERLINK("x")' }, { kind: "person", name: "<script>" }],
  }];
  assertEquals(reactionCounts(reactions, "; "), `${THUMBS_UP} 2`);
  assertEquals(reactionLine(reactions), `Reactions: ${THUMBS_UP} 2`);
  const exported = exportOf([[THUMBS_UP, { kind: "person", name: "=1+1\n@SUM" }]]);
  const canvas = boardToJsonCanvas(exported);
  assertEquals(
    JSON.parse(canvas).nodes.find((one: { id: string }) => one.id === "s1").notoriousReactions[0]
      .by[0].name,
    "=1+1\n@SUM",
  );
});

Deno.test("reactions import: a JSON Canvas file's reactions are read as claims, for the importer to vouch for", () => {
  const exported = exportOf([[THUMBS_UP, ANA]]);
  const imported = importJsonCanvas(boardToJsonCanvas(exported));
  assert(imported.ok);
  assertEquals(imported.blocks.find((block) => block.kind === "sticky")?.reactions, [
    { emoji: THUMBS_UP, by: [ANA] },
  ]);
});

Deno.test("reactions: 1,000 blocks of reactions read in well under a second", () => {
  const board = Board.create();
  for (let at = 0; at < 1_000; at++) {
    board.addBlock({ id: `b${at}`, kind: "sticky", x: at, y: 0, w: 100, h: 100 });
    for (let who = 0; who < 5; who++) {
      board.setReaction(`b${at}`, THUMBS_UP, { kind: "person", name: `P${who}` }, true);
    }
  }
  board.commit();
  const started = performance.now();
  const blocks = board.blocks();
  assertEquals(blocks.size, 1_000);
  assertEquals(blocks.get("b999")?.reactions?.[0]?.by.length, 5);
  assertFasterThan(performance.now() - started, 1_000, "read in under a second");
});
