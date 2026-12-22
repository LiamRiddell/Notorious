/**
 * @module
 * When the start card takes the keyboard (#2053): only once, as `autoFocus` turns on after having
 * been off, and only when nothing has the keyboard: never from the rename field, the find bar, an
 * open dialog or any other element the person is on, and never for a value that is no element.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { blocksSeenAfter, keyboardIsFree, takesKeyboard } from "../src/startCardFocus.ts";

const BODY = { tag: "body" };

Deno.test("start card focus: the keyboard is free for no element and for the body, and for nothing else", () => {
  assert(keyboardIsFree(null, BODY));
  assert(keyboardIsFree(undefined, BODY));
  assert(keyboardIsFree(BODY, BODY));
  for (const held of ["rename field", "find bar", "dialog button", "board stop", "toolbar"]) {
    assertFalse(keyboardIsFree({ tag: held }, BODY), held);
  }
});

Deno.test("start card focus: hostile values are never a reason to take the keyboard", () => {
  for (const value of [...PROTOTYPE_WORDS, ...TEXT_EDGES, 0, Number.NaN, {}, [], () => {}]) {
    assertFalse(keyboardIsFree(value, BODY), String(value));
  }
  // No body to compare with: only no element is free.
  assertFalse(keyboardIsFree({}, undefined));
  assert(keyboardIsFree(null, undefined));
});

Deno.test("start card focus: it takes the keyboard once, when autoFocus turns on and the keyboard is free", () => {
  // The name's field was open, then done: autoFocus turned on and nothing has the keyboard.
  assert(takesKeyboard(false, true, BODY, BODY));
  assert(takesKeyboard(false, true, null, BODY));
  // Already on: a later render takes nothing.
  assertFalse(takesKeyboard(true, true, BODY, BODY));
  // Still off, or turning off: nothing.
  assertFalse(takesKeyboard(false, false, BODY, BODY));
  assertFalse(takesKeyboard(true, false, BODY, BODY));
});

Deno.test("start card focus: it never takes the keyboard from an element the person is on", () => {
  for (const held of ["rename field", "find bar", "an open dialog", "the board's stop"]) {
    assertEquals(takesKeyboard(false, true, { tag: held }, BODY), false, held);
  }
});

Deno.test("start card focus: a board that has had a block is known when an undo empties it again", () => {
  const opened = { board: "one", had: false };
  // Opened empty: no block seen, so the card takes the keyboard.
  assertFalse(blocksSeenAfter(opened, "one", 0).had);
  // A block arrives, then an undo empties the board: the memory stays.
  const withBlock = blocksSeenAfter(opened, "one", 1);
  assert(withBlock.had);
  assert(blocksSeenAfter(withBlock, "one", 0).had);
  // Another board starts again.
  assertFalse(blocksSeenAfter(withBlock, "two", 0).had);
  assert(blocksSeenAfter(withBlock, "two", 3).had);
});

Deno.test("start card focus: hostile block counts are never a block seen", () => {
  const opened = { board: "one", had: false };
  for (const count of [0, -1, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
    assertFalse(blocksSeenAfter(opened, "one", count).had, String(count));
  }
  for (const board of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertFalse(blocksSeenAfter({ board, had: false }, board, 0).had, board);
    assertEquals(blocksSeenAfter({ board: "x", had: true }, board, 0).board, board);
  }
});
