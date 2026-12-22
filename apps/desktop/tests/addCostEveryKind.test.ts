/**
 * @module
 * What adding a block costs the board actor, kind by kind (#2269). A new note once came back
 * about 740 ms after the click where a sticky came back in 8 ms; the profile showed the page's
 * main thread idle and the actor's commit the same for every kind (about 0.2 ms), so the time
 * was the machine's load, not the note. This holds the commit's half of that: no kind's add costs
 * the actor more than a small multiple of a sticky's, and none takes anywhere near the 50 ms a
 * card may take to appear.
 */
import { assert } from "@std/assert";
import type { CommandCall } from "@notorious/protocol";
import { KINDS, seeded } from "./everyKindBoard.ts";

/**
 * How many blocks of one kind are added to take the median of.
 */
const ADDS = 25;

/**
 * The most the median commit of one add may cost, in milliseconds: the page's budget for a card
 * to appear is 50 ms, and the actor's commit is a few tenths of one.
 */
const MEDIAN_LIMIT_MS = 10;

/**
 * Kinds whose add is not one `board.block.add` of the block's own: a group is made of members and
 * a board link by a paste, both measured by their own suites.
 */
const OTHER_ADDS: readonly string[] = ["group", "boardLink"];

/**
 * The calls that add one more block of `kind`, the `index`th, clear of every block before it.
 */
function nextAdd(kind: string, index: number): readonly CommandCall[] {
  const calls = KINDS[kind]?.(20_000 + index * 600, 20_000) ?? [];
  return calls.map((call) => {
    const { input } = call;
    if (typeof input !== "object" || input === null || !("block" in input)) return call;
    const { block } = input;
    if (typeof block !== "object" || block === null) return call;
    return { command: call.command, input: { block: { ...block, id: `added-${kind}-${index}` } } };
  });
}

/**
 * The median of the times, in milliseconds.
 */
function median(times: readonly number[]): number {
  const sorted = [...times].sort((earlier, later) => earlier - later);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.POSITIVE_INFINITY;
}

Deno.test("adding a block of any alpha kind commits in far under a card's 50 ms", () => {
  const slow: string[] = [];
  for (const kind of Object.keys(KINDS).filter((name) => !OTHER_ADDS.includes(name))) {
    const { run } = seeded("sticky");
    const times: number[] = [];
    for (let index = 0; index < ADDS; index += 1) {
      const calls = nextAdd(kind, index);
      assert(calls.length > 0, `${kind} has an add to measure`);
      const start = performance.now();
      const done = run(calls);
      times.push(performance.now() - start);
      assert(done?.type === "done", `${kind} add ${index} is accepted`);
    }
    if (median(times) > MEDIAN_LIMIT_MS) slow.push(`${kind} ${median(times).toFixed(1)} ms`);
  }
  assert(slow.length === 0, `adds over ${MEDIAN_LIMIT_MS} ms at the median: ${slow.join(", ")}`);
});

Deno.test("a note's add costs the actor no more than ten times a sticky's, plus a millisecond", () => {
  const cost = (kind: string): number => {
    const { run } = seeded("sticky");
    const times: number[] = [];
    for (let index = 0; index < ADDS; index += 1) {
      const calls = nextAdd(kind, index);
      const start = performance.now();
      run(calls);
      times.push(performance.now() - start);
    }
    return median(times);
  };
  assert(cost("note") <= cost("sticky") * 10 + 1, "a note is not the slow kind");
});
