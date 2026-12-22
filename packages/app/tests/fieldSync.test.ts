/**
 * @module
 * Tests for one field of an edit kept in step with the board (../src/editing/fieldSync.ts):
 * the smallest commands for what was typed, a refused change put back, and someone else's
 * change laid in through the person's own typing so both sides end with the same text.
 */
import { assert, assertEquals } from "@std/assert";
import { ChangeSet } from "@codemirror/state";
import { MAX_OPERATION_TEXT, MAX_OPERATIONS } from "@notorious/protocol";
import type { CommandCall } from "../src/edits.ts";
import {
  changeBetween,
  commandsFor,
  FieldSync,
  insertionPieces,
  sameText,
  textOf,
} from "../src/editing/fieldSync.ts";
import { rawTextCallInput } from "./textCalls.ts";

/**
 * Applies text commands to a string, as the board does.
 */
function applyCalls(text: string, calls: readonly CommandCall[]): string {
  let result = text;
  for (const call of calls) {
    const input = rawTextCallInput(call);
    if (call.command === "board.block.rename") result = input.title ?? "";
    if (call.command === "board.text.delete") {
      result = result.slice(0, input.at) + result.slice((input.at ?? 0) + (input.length ?? 0));
    }
    if (call.command === "board.text.insert") {
      result = result.slice(0, input.at) + (input.text ?? "") + result.slice(input.at);
    }
  }
  return result;
}

/**
 * A change typed into `text`: `insert` replacing `from` to `to`.
 */
function typed(text: string, from: number, to: number, insert: string): ChangeSet {
  return ChangeSet.of([{ from, to, insert }], text.length);
}

Deno.test("field sync: the one change between two texts, never splitting a character", () => {
  const apply = (before: string, after: string) =>
    changeBetween(before, after).apply(textOf(before)).toString();
  for (
    const [before = "", after = ""] of [
      ["Pack", "Pack a hat"],
      ["Pack a hat", "Pack"],
      ["Pack a hat", "Pick a cap"],
      ["", "x"],
      ["same", "same"],
      ["a\nb", "a\n\nb"],
      ["x\u{1F600}y", "x\u{1F601}y"],
      ["\u{1F600}", "\u{1F600}\u{1F600}"],
    ]
  ) assertEquals(apply(before, after), after);
  assert(changeBetween("same", "same").empty);
  // The two halves of an emoji that differs only in its second half are replaced together.
  changeBetween("x\u{1F600}y", "x\u{1F601}y").iterChanges((fromA, toA) => {
    assertEquals([fromA, toA], [1, 3]);
  });
});

Deno.test("field sync: long text goes in pieces the board takes, never split mid-character", () => {
  assertEquals(insertionPieces(""), []);
  assertEquals(insertionPieces("abcde", 2), ["ab", "cd", "e"]);
  // An emoji straddling the limit stays whole in the next piece.
  assertEquals(insertionPieces("a\u{1F600}b", 2), ["a", "\u{1F600}", "b"]);
  const big = "x".repeat(MAX_OPERATION_TEXT * 2 + 5);
  const pieces = insertionPieces(big);
  assertEquals(pieces.map((piece) => piece.length), [MAX_OPERATION_TEXT, MAX_OPERATION_TEXT, 5]);
  assertEquals(insertionPieces("abc", Number.NaN), ["abc"]);
});

Deno.test("field sync: a title is one rename; a body the smallest deletions and insertions", () => {
  const title = textOf("Week one");
  assertEquals(commandsFor("title", "f1", title, typed("Week one", 5, 8, "two")), [
    { command: "board.block.rename", input: { id: "f1", title: "Week two" } },
  ]);
  const body = "Pack a hat";
  const two = ChangeSet.of([{ from: 0, to: 4, insert: "Take" }, { from: 10, insert: "!" }], 10);
  const calls = commandsFor("text", "s1", textOf(body), two);
  // The last range first, so every position is right when it is applied.
  assertEquals(calls.map((call) => call.command), [
    "board.text.insert",
    "board.text.delete",
    "board.text.insert",
  ]);
  assertEquals(applyCalls(body, calls), "Take a hat!");
  assertEquals(commandsFor("text", "s1", textOf(body), ChangeSet.empty(10)), []);
  const big = "y".repeat(250_000);
  const pasted = commandsFor("text", "s1", textOf(body), typed(body, 10, 10, big));
  assertEquals(pasted.length, 3);
  assertEquals(applyCalls(body, pasted), body + big);
});

Deno.test("field sync: many scattered ranges become one covering range within the command limit", () => {
  const text = "ab".repeat(MAX_OPERATIONS);
  const ranges = Array.from({ length: MAX_OPERATIONS }, (_, index) => ({
    from: index * 2,
    to: index * 2 + 1,
    insert: "Z",
  }));
  const changes = ChangeSet.of(ranges, text.length);
  const calls = commandsFor("text", "n1", textOf(text), changes);
  assert(calls.length <= MAX_OPERATIONS, String(calls.length));
  assertEquals(applyCalls(text, calls), changes.apply(textOf(text)).toString());
});

Deno.test("field sync: typing is sent once, and a refused change waits again with what followed", () => {
  const sync = new FieldSync("text", "Pack");
  assertEquals([sync.dirty, sync.busy, sync.send("s1")], [false, false, []]);
  sync.local(typed("Pack", 4, 4, " a"));
  sync.local(typed("Pack a", 6, 6, " hat"));
  const first = sync.send("s1");
  assertEquals(applyCalls("Pack", first), "Pack a hat");
  assertEquals([sync.busy, sync.send("s1")], [true, []], "one change on its way at a time");
  sync.local(typed("Pack a hat", 10, 10, "!"));
  sync.sent(false);
  assertEquals(sync.current(), "Pack a hat!");
  const again = sync.send("s1");
  assertEquals(applyCalls("Pack", again), "Pack a hat!", "the refused typing is sent again");
  sync.sent(true);
  assertEquals([sync.dirty, sync.current()], [false, "Pack a hat!"]);
});

Deno.test("field sync: someone else's change is laid in through the person's typing", () => {
  const sync = new FieldSync("text", "Pack");
  sync.local(typed("Pack", 4, 4, " mine"));
  let document = textOf("Pack mine");
  // Someone else put "Theirs: " at the start on the board while "mine" waited.
  const theirs = sync.remote("Theirs: Pack");
  assert(theirs !== null);
  document = theirs.apply(document);
  assertEquals(document.toString(), "Theirs: Pack mine");
  assertEquals(sync.current(), "Theirs: Pack mine");
  const board = applyCalls("Theirs: Pack", sync.send("s1"));
  assertEquals(board, document.toString(), "the board and the editor agree");
  sync.sent(true);
  assertEquals([sync.remote("Theirs: Pack mine"), sync.remote("Theirs: Pack mine")], [null, null]);
});

Deno.test("field sync: a change seen while one is on its way waits for its answer", () => {
  const sync = new FieldSync("title", "Week one");
  sync.local(typed("Week one", 5, 8, "two"));
  sync.send("f1");
  assertEquals(sync.remote("Week one"), null, "a stale board while sending is not someone else");
  sync.sent(true);
  assertEquals(sync.remote("Week two"), null);
});

Deno.test("field sync: a draft kept from a refused edit waits to be sent when the edit opens", () => {
  const sync = new FieldSync("text", "Pack", "Pack a hat");
  assertEquals([sync.dirty, sync.current()], [true, "Pack a hat"]);
  assertEquals(applyCalls("Pack", sync.send("s1")), "Pack a hat");
  assertEquals(new FieldSync("text", "Pack", undefined).dirty, false);
});

Deno.test("field sync: hostile: random typing on both sides always converges", () => {
  // A seeded generator, so a failure repeats.
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const words = ["a", "\u{1F600}", "\n", "Ρ", "<b>", "  ", "__proto__"];
  for (let round = 0; round < 200; round++) {
    const sync = new FieldSync("text", "start");
    let document = textOf("start");
    let board = "start";
    for (let step = 0; step < 6; step++) {
      const at = Math.floor(random() * (document.length + 1));
      const word = words[Math.floor(random() * words.length)] ?? "";
      const mine = typed(document.toString(), at, at, word);
      document = mine.apply(document);
      sync.local(mine);
      if (random() < 0.5) {
        // Someone else inserts at a whole character of the board's text.
        const place = Math.min(board.length, Math.floor(random() * (board.length + 1)));
        const safe = /[\uDC00-\uDFFF]/.test(board[place] ?? "") ? place - 1 : place;
        board = board.slice(0, safe) + "X" + board.slice(safe);
        const theirs = sync.remote(board);
        if (theirs !== null) document = theirs.apply(document);
      }
    }
    board = applyCalls(board, sync.send("s1"));
    sync.sent(true);
    assert(sameText(document, board), `round ${round}: ${document.toString()} / ${board}`);
  }
});
