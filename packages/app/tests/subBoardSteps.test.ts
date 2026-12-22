/**
 * @module
 * New sub board as one undo step (#1745): an undo that takes the card off the board moves the board
 * it made, while empty, to Recently deleted; a redo that puts the card back restores exactly that
 * removal. A board someone filled since stays, a card not made by New sub board is left alone, a
 * vault that refuses changes nothing more, and what is remembered is bounded.
 */
import { assertEquals } from "@std/assert";
import {
  forgetSubBoards,
  MAX_FRESH_CARDS,
  rememberSubBoard,
  steppedSubBoards,
  type SubBoardStepHost,
} from "../src/subBoardSteps.ts";
import type { TreeChange, TreeEntry } from "../src/types.ts";

const BOARD = "board-a";

/**
 * A tree entry for a board with `document`.
 */
function entry(id: string, document: string): TreeEntry {
  return {
    id,
    kind: "board",
    name: "Untitled board",
    parent: null,
    index: 0,
    documentId: document,
  };
}

/**
 * A host over a stand-in vault: the cards on the board, the boards' block counts, every vault
 * command recorded, and the removal each delete answers.
 */
function host(
  options: {
    cards?: string[];
    blocks?: Record<string, number>;
    refuse?: boolean;
  } = {},
) {
  const cards = new Set(options.cards ?? []);
  const sent: string[] = [];
  const stepHost: SubBoardStepHost = {
    board: BOARD,
    has: (block) => cards.has(block),
    entries: () => [entry("e1", "doc-1"), entry("e2", "doc-2")],
    blocksOn: (document) => options.blocks?.[document] ?? null,
    vault: (command, input): Promise<TreeChange | null> => {
      sent.push(`${command} ${JSON.stringify(input)}`);
      if (options.refuse === true) return Promise.resolve(null);
      const change: TreeChange = { entries: [], created: null, board: null, removal: "removal-1" };
      return Promise.resolve(change);
    },
  };
  return { stepHost, cards, sent };
}

Deno.test("sub board steps: an undo that removes the card moves its empty board to Recently deleted", async () => {
  forgetSubBoards();
  rememberSubBoard(BOARD, "card-1", "doc-1");
  const { stepHost, sent } = host({ blocks: { "doc-1": 0 } });
  await steppedSubBoards(stepHost, "undo");
  assertEquals(sent, [`vault.entry.remove {"entry":"e1"}`]);
  await steppedSubBoards(stepHost, "undo");
  assertEquals(sent.length, 1, "a second undo removes nothing twice");
});

Deno.test("sub board steps: a redo that puts the card back restores that removal", async () => {
  forgetSubBoards();
  rememberSubBoard(BOARD, "card-1", "doc-1");
  const { stepHost, cards, sent } = host({ blocks: { "doc-1": 0 } });
  await steppedSubBoards(stepHost, "undo");
  cards.add("card-1");
  await steppedSubBoards(stepHost, "redo");
  assertEquals(sent[1], `vault.entry.restore {"removal":"removal-1"}`);
  await steppedSubBoards(stepHost, "redo");
  assertEquals(sent.length, 2, "restored once");
});

Deno.test("sub board steps: a board the person filled since is left in the vault", async () => {
  forgetSubBoards();
  rememberSubBoard(BOARD, "card-1", "doc-1");
  const { stepHost, sent } = host({ blocks: { "doc-1": 3 } });
  await steppedSubBoards(stepHost, "undo");
  assertEquals(sent, []);
});

Deno.test("sub board steps: a card still on the board, or never made here, changes nothing", async () => {
  forgetSubBoards();
  rememberSubBoard(BOARD, "card-1", "doc-1");
  const { stepHost, sent } = host({ cards: ["card-1"], blocks: { "doc-1": 0 } });
  await steppedSubBoards(stepHost, "undo");
  assertEquals(sent, [], "the card is still there");
  const other = host({ blocks: { "doc-1": 0 } });
  forgetSubBoards();
  await steppedSubBoards(other.stepHost, "undo");
  assertEquals(other.sent, [], "nothing remembered");
  rememberSubBoard("another-board", "card-1", "doc-1");
  await steppedSubBoards(other.stepHost, "undo");
  assertEquals(other.sent, [], "remembered for another board only");
});

Deno.test("sub board steps: a board not in the tree, or a refusing vault, is not removed twice", async () => {
  forgetSubBoards();
  rememberSubBoard(BOARD, "card-1", "doc-missing");
  const gone = host({ blocks: {} });
  await steppedSubBoards(gone.stepHost, "undo");
  assertEquals(gone.sent, []);
  forgetSubBoards();
  rememberSubBoard(BOARD, "card-1", "doc-1");
  const refused = host({ refuse: true, blocks: { "doc-1": 0 } });
  await steppedSubBoards(refused.stepHost, "undo");
  await steppedSubBoards(refused.stepHost, "redo");
  assertEquals(refused.sent.length, 1, "a refused delete has nothing to restore");
});

Deno.test("sub board steps: only the latest cards are remembered, and prototype names are plain ids", async () => {
  forgetSubBoards();
  for (let index = 0; index < MAX_FRESH_CARDS + 10; index++) {
    rememberSubBoard(BOARD, `card-${index}`, "doc-1");
  }
  rememberSubBoard(BOARD, "__proto__", "doc-2");
  const { stepHost, sent } = host({ blocks: { "doc-1": 0, "doc-2": 0 } });
  await steppedSubBoards(stepHost, "undo");
  assertEquals(sent.length, MAX_FRESH_CARDS, "the oldest cards were let go");
  assertEquals(Object.hasOwn(Object.prototype, "removal"), false);
});
