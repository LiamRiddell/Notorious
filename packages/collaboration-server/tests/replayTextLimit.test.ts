/**
 * @module
 * A replay frame reads a block's text within the board's limit (#837), as the live board reads it
 * (#810): two replicas that each type within the million character limit can merge past it, and
 * the frame then carries the text cut at the limit on a whole character, so the page takes it.
 * Before, every frame holding such a note was refused by the protocol and nothing could be drawn.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Board, CrdtDocument, type HistoryBlock, MAX_TEXT } from "@notorious/model";
import { type ErrorReply, parseReplayReply, type ReplayReply } from "@notorious/protocol";
import { ReplayHost, ReplayIndex, ReplaySession } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BEN";

const FACE = String.fromCodePoint(0x1f600);

/**
 * A note's fields as the history reader hands them out.
 */
function noteFields(id: string): HistoryBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 300,
    h: 300,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * An index of one change that adds a note `id` holding `text`, as plain data.
 */
function indexWithText(id: string, text: string): ReplayIndex {
  const index = new ReplayIndex();
  index.add({
    peer: "1",
    counter: 0,
    length: 1,
    time: 1,
    message: null,
    blocks: new Map([[id, noteFields(id)]]),
    texts: new Map([[id, text]]),
    connectors: new Map(),
  });
  return index;
}

/**
 * A note two replicas each grew within the limit, merged past it: 800,000 characters typed, then
 * 100,000 typed at the start by one replica and 101,001 at the end by the other, with a face
 * placed so the limit falls between its two halves.
 */
function mergedNote(): Board {
  const first = Board.create();
  first.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 300, h: 300 });
  first.insertText("n", 0, "a".repeat(800_000));
  first.commit("typed");
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  // Each replica stays within the limit; merged, the note is 1,001,001 characters long.
  first.insertText("n", 0, "b".repeat(100_000));
  second.insertText("n", 800_000, "c".repeat(99_999) + FACE + "c".repeat(1_000));
  first.commit("first typed");
  second.commit("second typed");
  first.document.import(second.document.exportSince(null));
  return first;
}

Deno.test("replay text limit: text within the limit is drawn as it is", () => {
  for (const text of ["", "Flights: 2 x 640", FACE, "t".repeat(MAX_TEXT)]) {
    assertEquals(indexWithText("n", text).blockAt("n", 0)?.text, text);
  }
  assertEquals(indexWithText("n", "x").textAt("n", 0), "x");
});

Deno.test("replay text limit: text past the limit is cut there on a whole character", () => {
  assertEquals(indexWithText("n", "t".repeat(MAX_TEXT + 1)).blockAt("n", 0)?.text.length, MAX_TEXT);
  // The limit falls between the two halves of the face, so the face goes whole.
  const text = "t".repeat(MAX_TEXT - 1) + FACE + "tail";
  const cut = present(indexWithText("n", text).blockAt("n", 0), "block").text;
  assertEquals(cut.length, MAX_TEXT - 1);
  assert(cut.isWellFormed());
  // What the index keeps is the text as stored; only the frame is cut.
  assertEquals(indexWithText("n", text).textAt("n", 0), text);
});

Deno.test("replay text limit: a note two replicas merged past the limit replays", () => {
  const board = mergedNote();
  const live = present(board.block("n"), "the live note").text;
  assertEquals(live.length, MAX_TEXT - 1, "the live board cuts before the face");
  const replies: (ReplayReply | ErrorReply)[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => work());
  const state = board.document.exportSnapshot();
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state }, 1);
  host.receive({ type: "replay.seek", id: 2, session: "r1", at: { index: 99 } }, 2);
  const frame = replies.at(-1);
  assert(frame?.type === "replay.frame", "a frame is answered");
  const parsed = parseReplayReply(frame);
  assert(parsed.ok, parsed.ok ? "" : parsed.problem.message);
  assertEquals(frame.blocks.find((block) => block.id === "n")?.text, live);
});

Deno.test("replay text limit: patches from before the merge carry the cut text too", () => {
  const board = mergedNote();
  const live = present(board.block("n"), "the live note").text;
  const replies: (ReplayReply | ErrorReply)[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => work());
  const state = board.document.exportSnapshot();
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state }, 1);
  const opened = replies.at(-1);
  assert(opened?.type === "replay.opened");
  // Every point in order, so each frame after the first is a patch.
  for (let point = -1; point < opened.changes; point++) {
    host.receive({ type: "replay.seek", id: 2 + point, session: "r1", at: { index: point } }, 2);
    const frame = replies.at(-1);
    assert(frame?.type === "replay.frame", `a frame at ${point}`);
    assert(parseReplayReply(frame).ok, `the frame at ${point} reads back`);
  }
  const last = replies.at(-1);
  assert(last?.type === "replay.frame" && !last.full, "the last frame is a patch");
  assertEquals(last.blocks.find((block) => block.id === "n")?.text, live);
});

Deno.test("replay text limit: hostile: edge text and notes named for inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const index = indexWithText(word, word.repeat(MAX_TEXT / 4));
      const block = present(index.blockAt(word, 0), word);
      assert(block.text.length <= MAX_TEXT, word);
      const frame = new ReplaySession(BOARD, index).seek({ index: 0 });
      assertEquals(frame.blocks.map((each) => each.id), [word]);
    }
    for (const text of TEXT_EDGES) {
      const read = present(indexWithText("n", text).blockAt("n", 0), "block").text;
      assertEquals(read, text, "edge text within the limit is drawn exactly");
    }
  });
});
