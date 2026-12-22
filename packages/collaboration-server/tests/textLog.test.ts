/**
 * @module
 * The log of text edits by change (#475, ADR-0171), called directly: it keeps only insertions
 * and deletions with each change's writer and what it undid, answers the changes since an
 * entry's base in order with the changes before it the entry and later undos put text back
 * from, drops its oldest changes past its size, and then refuses what it no longer holds rather
 * than answering part of it.
 */
import { assertEquals } from "@std/assert";
import type { BoardOperation } from "@notorious/protocol";
import { TextLog } from "../src/textLog.ts";
import type { TextWindow } from "../src/textRebase.ts";

const MOVE: BoardOperation = { action: "move", id: "b", x: 0, y: 0 };

/**
 * An insertion of `text` at 0 in block b.
 */
function typed(text: string): BoardOperation {
  return { action: "insert", id: "b", at: 0, text };
}

/**
 * The changes' numbers on each side of a window's base, or null for no window.
 */
function seqs(window: TextWindow | null): [number[], number[]] | null {
  if (window === null) return null;
  return [window.before.map((change) => change.seq), window.since.map((change) => change.seq)];
}

/**
 * The text edits a window's changes since its base applied, in order.
 */
function since(window: TextWindow | null): BoardOperation[] | null {
  return window === null ? null : window.since.flatMap((change) => change.operations);
}

Deno.test("text log: keeps each change's text edits, and nothing of a change without any", () => {
  const log = new TextLog();
  log.append(1, [MOVE]);
  log.append(2, [typed("a"), MOVE, { action: "delete", id: "b", at: 0, length: 1 }], "s1");
  log.append(3, [typed("c")], "s2");
  assertEquals(log.size, 3);
  assertEquals(since(log.window(0, 3, null)), [
    typed("a"),
    { action: "delete", id: "b", at: 0, length: 1 },
    typed("c"),
  ]);
  assertEquals(log.window(0, 3, null)?.since.map((change) => change.writer), ["s1", "s2"]);
  assertEquals(since(log.window(2, 3, null)), [typed("c")]);
  assertEquals(since(log.window(1, 2, null))?.length, 2);
  assertEquals(since(log.window(3, 3, null)), []);
  assertEquals(since(log.window(3, 10, null)), []);
});

Deno.test("text log: edge: a window from a change to itself, or past the newest, is empty", () => {
  const log = new TextLog();
  assertEquals(seqs(log.window(0, 0, null)), [[], []]);
  log.append(5, [typed("x")]);
  assertEquals(seqs(log.window(5, 4, null)), [[], []]);
  assertEquals(seqs(log.window(4, 4, null)), [[], []]);
  assertEquals(seqs(log.window(4, 5, null)), [[], [5]]);
});

Deno.test("text log: drops its oldest changes past its size, then refuses what they held", () => {
  const log = new TextLog(3);
  log.append(1, [typed("a")]);
  log.append(2, [typed("b"), typed("c")]);
  log.append(3, [typed("d")]);
  assertEquals(log.size, 3);
  assertEquals(log.window(0, 3, null), null, "change 1 is gone");
  assertEquals(since(log.window(1, 3, null)), [typed("b"), typed("c"), typed("d")]);
  // A change larger than the whole log empties it.
  log.append(4, [typed("1"), typed("2"), typed("3"), typed("4")]);
  assertEquals(log.size, 0);
  assertEquals(log.window(3, 4, null), null);
  assertEquals(seqs(log.window(4, 4, null)), [[], []]);
});

Deno.test("text log: hostile: a flood of typing stays within the log's size", () => {
  const log = new TextLog(1_000);
  for (let change = 1; change <= 10_000; change++) log.append(change, [typed("x")]);
  assertEquals(log.size, 1_000);
  assertEquals(log.window(8_999, 10_000, null), null);
  assertEquals(since(log.window(9_000, 10_000, null))?.length, 1_000);
});

Deno.test("text log: a window reads back to the changes the entry and later undos put text back from", () => {
  const log = new TextLog();
  const ada = (from: number, to: number) => ({ from, to, writer: "ada" });
  log.append(1, [typed("a")], "ada");
  log.append(2, [typed("b")], "ada");
  log.append(3, [typed("c")], "cy");
  log.append(4, [typed("d")], "ada");
  log.append(5, [typed("e")], "cy");
  // An entry for change 4 alone reads change 4 before its base.
  assertEquals(seqs(log.window(4, 5, ada(4, 4))), [[4], [5]]);
  // An edit session merged from change 2 reads 2 to 4.
  assertEquals(seqs(log.window(4, 5, ada(2, 4))), [[2, 3, 4], [5]]);
  // A later undo of changes 1 to 1 reaches further back; without reach, it does not.
  log.append(6, [typed("f")], "ada", ada(1, 1));
  assertEquals(seqs(log.window(4, 6, ada(4, 4))), [[1, 2, 3, 4], [5, 6]]);
  assertEquals(seqs(log.window(4, 6, ada(4, 4), false)), [[4], [5, 6]]);
  assertEquals(log.window(4, 6, ada(4, 4))?.since.at(-1)?.undoes, ada(1, 1));
});

Deno.test("text log: hostile: an undo naming changes that are not there reaches only what it holds", () => {
  const log = new TextLog(3);
  log.append(1, [typed("a")]);
  log.append(2, [typed("b")]);
  log.append(3, [typed("c")]);
  log.append(4, [typed("d")], "ada", { from: -1e9, to: 99, writer: "ada" });
  log.append(5, [typed("e")], "ada", { from: Number.NaN, to: Number.NaN, writer: "" });
  // Change 2 is the newest dropped; nothing before 3 is read, whatever an undo names.
  assertEquals(seqs(log.window(4, 5, { from: 4, to: 4, writer: "ada" })), [[3, 4], [5]]);
});
