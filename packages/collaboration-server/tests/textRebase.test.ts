/**
 * @module
 * Moving an undo's text edits past the typing done since (#475), called directly: where a
 * position lands after a deletion, each pair of an insertion and a deletion, the split around
 * text someone typed inside a range the undo deletes, edits that pass each other unchanged, the
 * budget, and a seeded sweep in which undoing a writer's typing after others typed and deleted
 * around it removes exactly that writer's characters.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { BoardOperation } from "@notorious/protocol";
import {
  type AppliedChange,
  isTextOperation,
  MAX_REBASE_STEPS,
  rebaseOperations,
  type TextOperation,
} from "../src/textRebase.ts";

/**
 * An insertion into block b.
 */
function insert(at: number, text: string, id = "b"): TextOperation {
  return { action: "insert", id, at, text };
}

/**
 * A deletion from block b.
 */
function remove(at: number, length: number, id = "b"): TextOperation {
  return { action: "delete", id, at, length };
}

/**
 * Applies text edits to a string, as the board applies them to one block's text.
 */
function apply(text: string, operations: readonly BoardOperation[]): string {
  let result = text;
  for (const operation of operations) {
    if (operation.action === "insert") {
      result = result.slice(0, operation.at) + operation.text + result.slice(operation.at);
    } else if (operation.action === "delete") {
      result = result.slice(0, operation.at) + result.slice(operation.at + operation.length);
    }
  }
  return result;
}

Deno.test("text rebase: an insertion past deletions lands where the deleted text was", () => {
  // Before the deleted stretch, after it, inside it, and at either edge of it.
  assertEquals(rebaseOperations([insert(3, "x")], [remove(5, 2)]), [insert(3, "x")]);
  assertEquals(rebaseOperations([insert(9, "x")], [remove(5, 2)]), [insert(7, "x")]);
  assertEquals(rebaseOperations([insert(6, "x")], [remove(5, 2)]), [insert(5, "x")]);
  assertEquals(rebaseOperations([insert(7, "x")], [remove(5, 2)]), [insert(5, "x")]);
  assertEquals(rebaseOperations([insert(0, "x")], [remove(0, 0)]), [insert(0, "x")]);
  assertEquals(rebaseOperations([insert(4, "x")], [remove(2, 0)]), [insert(4, "x")], "empty");
});

Deno.test("text rebase: only insertions and deletions are text edits", () => {
  assertEquals(isTextOperation(insert(0, "x")), true);
  assertEquals(isTextOperation(remove(0, 1)), true);
  assertEquals(isTextOperation({ action: "title", id: "b", title: "x" }), false);
  assertEquals(isTextOperation({ action: "move", id: "b", x: 0, y: 0 }), false);
});

Deno.test("text rebase: the issue's case, a deletion moved past text typed in front of it", () => {
  // "hello", then A adds " world" (undo: delete 6 at 5), then C puts "NOTE: " in front.
  const text = apply("hello world", [insert(0, "NOTE: ")]);
  const moved = rebaseOperations([remove(5, 6)], [insert(0, "NOTE: ")]);
  assertEquals(moved, [remove(11, 6)]);
  assertEquals(apply(text, moved ?? []), "NOTE: hello");
});

Deno.test("text rebase: an insertion moves past insertions and deletions before it", () => {
  assertEquals(rebaseOperations([insert(5, "x")], [insert(2, "abc")]), [insert(8, "x")]);
  assertEquals(rebaseOperations([insert(5, "x")], [insert(7, "abc")]), [insert(5, "x")]);
  // At a tie the undo's text goes first.
  assertEquals(rebaseOperations([insert(5, "x")], [insert(5, "abc")]), [insert(5, "x")]);
  assertEquals(rebaseOperations([insert(5, "x")], [remove(1, 2)]), [insert(3, "x")]);
  assertEquals(rebaseOperations([insert(5, "x")], [remove(3, 5)]), [insert(3, "x")]);
  assertEquals(rebaseOperations([insert(5, "x")], [remove(5, 5)]), [insert(5, "x")]);
});

Deno.test("text rebase: a deletion keeps text typed inside its range, deleting around it", () => {
  // "hello big world": A's undo deletes " big world" (10 at 5); C typed "!" at 9.
  const text = apply("hello big world", [insert(9, "!")]);
  const moved = rebaseOperations([remove(5, 10)], [insert(9, "!")]);
  assertEquals(moved, [remove(10, 6), remove(5, 4)]);
  assertEquals(apply(text, moved ?? []), "hello!");
  // Text typed at either edge of the range is outside it.
  assertEquals(rebaseOperations([remove(5, 3)], [insert(5, "ab")]), [remove(7, 3)]);
  assertEquals(rebaseOperations([remove(5, 3)], [insert(8, "ab")]), [remove(5, 3)]);
});

Deno.test("text rebase: a deletion past deletions shrinks, or goes when its text is gone", () => {
  assertEquals(rebaseOperations([remove(5, 3)], [remove(0, 2)]), [remove(3, 3)]);
  assertEquals(rebaseOperations([remove(5, 3)], [remove(6, 1)]), [remove(5, 2)]);
  assertEquals(rebaseOperations([remove(5, 3)], [remove(4, 10)]), []);
  assertEquals(rebaseOperations([remove(5, 3)], [remove(7, 5)]), [remove(5, 2)]);
});

Deno.test("text rebase: edits of other blocks and edits that are not text pass unchanged", () => {
  const move: BoardOperation = { action: "move", id: "b", x: 1, y: 2 };
  assertEquals(rebaseOperations([move, remove(5, 1)], [insert(0, "xx", "other")]), [
    move,
    remove(5, 1),
  ]);
  assertEquals(rebaseOperations([move], [insert(0, "xx")]), [move]);
  assertEquals(rebaseOperations([], [insert(0, "xx")]), []);
  assertEquals(rebaseOperations([remove(1, 1)], []), [remove(1, 1)]);
});

Deno.test("text rebase: a list of edits moves in order, each past what the ones before it left", () => {
  // A typed "ab" then "cd" after it; the undo deletes "cd", then "ab". C typed "X" in front.
  const entry = [remove(2, 2), remove(0, 2)];
  const moved = rebaseOperations(entry, [insert(0, "X")]);
  assertEquals(apply("Xabcd", moved ?? []), "X");
  // C typed between A's two pieces: both of A's go and C's stays.
  const between = rebaseOperations(entry, [insert(2, "X")]);
  assertEquals(apply("abXcd", between ?? []), "X");
});

Deno.test("text rebase: a writer's own typing undone and redone in between moves nothing wrong", () => {
  // A typed "abc", then "Z" at 1, then undid the "Z": the "abc" undo moves past both.
  const moved = rebaseOperations([remove(0, 3)], [insert(1, "Z"), remove(1, 1)]);
  assertEquals(apply("abc", moved ?? []), "");
});

Deno.test("text rebase: a move that would take more steps than the budget is refused", () => {
  // Every other character deleted one by one leaves the text in pieces, each read on every step.
  const applied = Array.from({ length: 6_000 }, (_, index) => remove(index, 1));
  assertEquals(6_000 * 6_000 / 2 > MAX_REBASE_STEPS, true);
  assertEquals(rebaseOperations([remove(0, 1)], applied), null);
  // Edits of another block cost nothing, and a long run of typing stays one piece.
  const elsewhere = applied.map((operation) => ({ ...operation, id: "other" }));
  assertEquals(rebaseOperations([remove(0, 1)], elsewhere), [remove(0, 1)]);
  const typing = Array.from({ length: 50_000 }, (_, index) => insert(index, "x"));
  assertEquals(rebaseOperations([remove(0, 1)], typing), [remove(50_000, 1)]);
});

Deno.test("text rebase: hostile: block ids naming inherited properties are ordinary ids", () => {
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(rebaseOperations([remove(5, 6, word)], [insert(0, "NOTE: ", word)]), [
        remove(11, 6, word),
      ]);
    }
  });
});

Deno.test("text rebase: hostile: surrogate pairs and markup are counted as the board counts them", () => {
  const face = String.fromCodePoint(0x1f600);
  const moved = rebaseOperations([remove(5, 2)], [insert(0, face)]);
  assertEquals(moved, [remove(7, 2)]);
  const markup = "<script>alert(1)</script>";
  assertEquals(rebaseOperations([insert(3, "x")], [insert(0, markup)]), [
    insert(3 + markup.length, "x"),
  ]);
});

/**
 * A character and who typed it.
 */
interface Tagged {
  readonly character: string;
  readonly writer: string;
}

/**
 * Applies an edit to tagged text, tagging inserted characters with `writer`.
 */
function applyTagged(text: Tagged[], operation: TextOperation, writer: string): Tagged[] {
  if (operation.action === "insert") {
    const added = [...operation.text].map((character) => ({ character, writer }));
    return [...text.slice(0, operation.at), ...added, ...text.slice(operation.at)];
  }
  return [...text.slice(0, operation.at), ...text.slice(operation.at + operation.length)];
}

/**
 * A seeded generator of whole numbers below a bound.
 */
function seeded(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % below;
  };
}

Deno.test("text rebase: sweep: undoing A's typing after others typed and deleted removes only A's", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const random = seeded(seed);
    let text: Tagged[] = [..."the quick brown fox"].map((character) => ({
      character,
      writer: "o",
    }));
    // A types a run of capitals; its undo deletes them.
    const at = random(text.length + 1);
    const typed = "ABCDE".slice(0, 1 + random(5));
    text = applyTagged(text, insert(at, typed), "A");
    const undo = [remove(at, typed.length)];
    // Others type lower-case letters and delete anything, A's capitals included.
    const applied: TextOperation[] = [];
    for (let edit = 0; edit < 1 + random(6); edit++) {
      const operation = random(2) === 0 || text.length === 0
        ? insert(random(text.length + 1), "xyz".slice(0, 1 + random(3)))
        : remove(random(text.length), 0);
      const sized = operation.action === "delete"
        ? remove(operation.at, 1 + random(Math.min(4, text.length - operation.at)))
        : operation;
      text = applyTagged(text, sized, "C");
      applied.push(sized);
    }
    const moved = rebaseOperations(undo, applied) ?? [];
    let after = text;
    for (const operation of moved) {
      if (isTextOperation(operation)) after = applyTagged(after, operation, "A");
    }
    const expected = text.filter((tagged) => tagged.writer !== "A");
    assertEquals(after, expected, `seed ${seed}`);
  }
});

/**
 * A change by `writer` numbered `seq`, undoing that writer's changes `from` to `to` when given.
 */
function change(
  seq: number,
  writer: string,
  operations: TextOperation[],
  undid?: readonly [number, number],
): AppliedChange {
  const undoes = undid === undefined ? null : { from: undid[0], to: undid[1], writer };
  return { seq, writer, operations, undoes };
}

Deno.test("text rebase: two deletions undone in turn after a third writer typed keep their order (#813)", () => {
  // "hello world": Quinn deletes " world" (change 2), Pat deletes "hello" (3), Rae types "Hi "
  // (4). Pat undoes (5), then Quinn undoes: " world" goes back after "hello", not before it.
  const before = [change(2, "quinn", [remove(5, 6)])];
  const pat = change(5, "pat", [insert(3, "hello")], [3, 3]);
  const since = [change(3, "pat", [remove(0, 5)]), change(4, "rae", [insert(0, "Hi ")]), pat];
  const quinn = { from: 2, to: 2, writer: "quinn" };
  const moved = rebaseOperations([insert(5, " world")], { before, since, undoes: quinn });
  assertEquals(moved, [insert(8, " world")]);
  assertEquals(apply("Hi hello", moved ?? []), "Hi hello world");
  // The other way round: Quinn undoes first (5), then Pat, reading back to Quinn's change.
  const quinnFirst = change(5, "quinn", [insert(3, " world")], [2, 2]);
  const patMoved = rebaseOperations([insert(0, "hello")], {
    before: [change(2, "quinn", [remove(5, 6)]), change(3, "pat", [remove(0, 5)])],
    since: [change(4, "rae", [insert(0, "Hi ")]), quinnFirst],
    undoes: { from: 3, to: 3, writer: "pat" },
  });
  assertEquals(apply("Hi  world", patMoved ?? []), "Hi hello world");
});

Deno.test("text rebase: a writer's own typing undone and redone around another's comes back in order", () => {
  // Ada types "abc" (1), then "Z" after the "a" (2), undoes both (3, 4) and redoes both: the
  // redo of change 2 puts "Z" back after the "a", not in front (ADR-0081's case, now read
  // through the deleted text rather than canceled out).
  const before = [change(1, "ada", [insert(0, "abc")]), change(2, "ada", [insert(1, "Z")])];
  const since = [
    change(3, "ada", [remove(1, 1)], [2, 2]),
    change(4, "ada", [remove(0, 3)], [1, 1]),
    change(5, "ada", [insert(0, "abc")], [4, 4]),
  ];
  const moved = rebaseOperations([insert(1, "Z")], {
    before,
    since,
    undoes: { from: 3, to: 3, writer: "ada" },
  });
  assertEquals(apply("abc", moved ?? []), "aZbc");
});

Deno.test("text rebase: deleted text is put back only for its own writer and changes", () => {
  // Ada deleted two characters at 2 (change 1), then Cy two more there (change 2). Only Ada's
  // own deletion of the same length is put back for her; anyone else's undo, or one of another
  // length, goes straight after the character before, as typed new.
  const window = {
    before: [change(1, "ada", [remove(2, 2)]), change(2, "cy", [remove(2, 2)])],
    since: [change(3, "bo", [insert(2, "Q")])],
    undoes: { from: 1, to: 1, writer: "ada" },
  };
  // Ada's own "xy" goes back where it sat, behind the "Q" Bo typed there after both deletions.
  assertEquals(rebaseOperations([insert(2, "xy")], window), [insert(3, "xy")]);
  const stranger = { ...window, undoes: { from: 1, to: 1, writer: "eve" } };
  assertEquals(rebaseOperations([insert(2, "xy")], stranger), [insert(2, "xy")]);
  const wrongLength = rebaseOperations([insert(2, "xyz")], window);
  assertEquals(wrongLength, [insert(2, "xyz")]);
});

Deno.test("text rebase: text typed inside deleted text since splits the text put back around it", () => {
  // Ada deletes "bcd" from "abcde" (1); Bo types "X" where it was (2). Ada's undo puts "bcd"
  // back where it sat, after Bo's "X", which Bo typed after the deletion.
  const moved = rebaseOperations([insert(1, "bcd")], {
    before: [change(1, "ada", [remove(1, 3)])],
    since: [change(2, "bo", [insert(1, "X")])],
    undoes: { from: 1, to: 1, writer: "ada" },
  });
  assertEquals(apply("aXe", moved ?? []), "aXbcde");
});

Deno.test("text rebase: of two deletions an undo could put back, the later goes back first", () => {
  // "abc": Ada deletes "a" (1), Bo deletes "b" (2), Ada deletes "c" (3), and Ada's undo of her
  // edit session (changes 1 to 3) puts back "c" and then "a", each at 0. Bo's undo of change 2
  // then puts "b" back between them.
  const moved = rebaseOperations([insert(0, "b")], {
    before: [change(1, "ada", [remove(0, 1)]), change(2, "bo", [remove(0, 1)])],
    since: [
      change(3, "ada", [remove(0, 1)]),
      change(4, "ada", [insert(0, "c"), insert(0, "a")], [1, 3]),
    ],
    undoes: { from: 2, to: 2, writer: "bo" },
  });
  assertEquals(apply("ac", moved ?? []), "abc");
});
