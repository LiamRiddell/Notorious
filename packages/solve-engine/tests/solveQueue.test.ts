/**
 * @module
 * The notes waiting for one Solve worker (ADR-0160): the note being typed first, then the notes
 * on screen, then the rest, each in the order they came; a newer text replaces the one waiting
 * and its answer is null; a note is raised, never lowered. Boundary: an empty queue, one note, a
 * note raised to where it is. Hostile: prototype words as note ids, 10,000 notes taken in
 * order inside a frame's budget.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type QueuedNote, SOLVE_PRIORITIES, SolveQueue } from "../module.ts";

/**
 * A queued note whose answers are written to `answers` by note.
 */
function queued(
  note: string,
  text = note,
  answers: Map<string, string> = new Map(),
): QueuedNote {
  return {
    note,
    text,
    ticket: 0,
    settle: (lines) => void answers.set(`${note}:${text}`, lines === null ? "null" : "lines"),
    fail: () => void answers.set(`${note}:${text}`, "failed"),
  };
}

/**
 * The notes `queue` gives, in order, until it is empty.
 */
function order(queue: SolveQueue): string[] {
  const taken: string[] = [];
  for (let next = queue.next(); next !== undefined; next = queue.next()) taken.push(next.note);
  return taken;
}

Deno.test("solve queue: the typed note first, then the notes on screen, then the rest", () => {
  const queue = new SolveQueue();
  queue.add(queued("b1"), "background");
  queue.add(queued("v1"), "visible");
  queue.add(queued("b2"), "background");
  queue.add(queued("t1"), "typing");
  queue.add(queued("v2"), "visible");
  assertEquals(queue.size, 5);
  assertEquals(order(queue), ["t1", "v1", "v2", "b1", "b2"]);
  assertEquals(queue.size, 0);
  assertEquals(SOLVE_PRIORITIES, ["typing", "visible", "background"]);
});

Deno.test("solve queue: a newer text replaces the waiting one, which is answered null", () => {
  const answers = new Map<string, string>();
  const queue = new SolveQueue();
  queue.add(queued("n1", "2 * 3", answers), "background");
  queue.add(queued("n2", "x", answers), "background");
  queue.add(queued("n1", "2 * 3 =", answers), "background");
  assertEquals(answers.get("n1:2 * 3"), "null", "the overtaken text is never worked out");
  assertEquals(queue.size, 2);
  // The note waits once, with its newest text, behind the note that came before the new text.
  assertEquals(queue.next()?.note, "n2");
  assertEquals(queue.next()?.text, "2 * 3 =");
});

Deno.test("solve queue: a replaced note keeps the sooner of its two priorities", () => {
  const queue = new SolveQueue();
  queue.add(queued("n1", "a"), "typing");
  queue.add(queued("n1", "ab"), "background");
  assertEquals(queue.priorityOf("n1"), "typing", "a background redo never delays a typed note");
  queue.add(queued("n2", "a"), "background");
  queue.add(queued("n2", "ab"), "visible");
  assertEquals(queue.priorityOf("n2"), "visible");
});

Deno.test("solve queue: a waiting note is raised, never lowered, and an absent one is not added", () => {
  const queue = new SolveQueue();
  queue.add(queued("b1"), "background");
  queue.add(queued("b2"), "background");
  assertEquals(queue.raise("b2", "visible"), true);
  assertEquals(queue.raise("b2", "background"), false, "never lowered");
  assertEquals(queue.raise("b2", "visible"), false, "boundary: raised to where it is");
  assertEquals(queue.raise("gone", "typing"), false);
  assertEquals(queue.priorityOf("gone"), undefined);
  assertEquals(order(queue), ["b2", "b1"]);
});

Deno.test("solve queue: boundary: an empty queue gives nothing, drains to nothing", () => {
  const queue = new SolveQueue();
  assertEquals(queue.next(), undefined);
  assertEquals(queue.drain(), []);
  assertEquals(queue.size, 0);
  queue.add(queued("only"), "visible");
  assertEquals(queue.drain().map((note) => note.note), ["only"]);
  assertEquals(queue.next(), undefined, "drained");
});

Deno.test("solve queue: drain gives every waiting note, soonest first", () => {
  const queue = new SolveQueue();
  queue.add(queued("b"), "background");
  queue.add(queued("t"), "typing");
  queue.add(queued("v"), "visible");
  assertEquals(queue.drain().map((note) => note.note), ["t", "v", "b"]);
  assertEquals(queue.size, 0);
});

Deno.test("solve queue: hostile: prototype words as notes wait like any other", async () => {
  await expectPrototypeUntouched(() => {
    const queue = new SolveQueue();
    for (const word of PROTOTYPE_WORDS) queue.add(queued(word), "background");
    assertEquals(queue.size, PROTOTYPE_WORDS.length);
    assertEquals(queue.priorityOf("toString"), "background");
    assertEquals(queue.raise("constructor", "typing"), true);
    assertEquals(queue.next()?.note, "constructor");
    assertEquals(order(queue).length, PROTOTYPE_WORDS.length - 1);
  });
});

Deno.test("solve queue: hostile: 10,000 notes go through in order inside a frame", () => {
  // The notes are made before the clock starts: only the queue's own work is timed. The bound is
  // the time a change has to reach every client, loose enough for a test run sharing the machine.
  const notes = Array.from({ length: 10_000 }, (_, note) => queued(`n${note}`));
  const typed = queued("typed");
  const queue = new SolveQueue();
  const started = performance.now();
  notes.forEach((note, index) => queue.add(note, index % 2 === 0 ? "background" : "visible"));
  queue.add(typed, "typing");
  const taken = order(queue);
  const took = performance.now() - started;
  assertEquals(taken[0], "typed");
  assertEquals(taken[1], "n1");
  assertEquals(taken[5_001], "n0");
  assertEquals(taken.length, 10_001);
  assertFasterThan(took, 50, `queueing took ${took} ms`);
});
