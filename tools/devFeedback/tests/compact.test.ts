import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { LimitExceededError } from "@notorious/validation/errors";
import { chooseCompaction, COMPACT_TO, type NamedEvent } from "../compact.ts";
import { FEEDBACK_LIMITS, type FeedbackEvent } from "../schema.ts";
import { encodeStep } from "../steps.ts";
import { capture, temporaryStore } from "./fixtures.ts";

const LIMIT = FEEDBACK_LIMITS.events;

/**
 * One run's lines: 60 steps, each written when it starts and when it ends, then 20 spoken lines.
 */
function writeRun(
  run: number,
  add: (kind: FeedbackEvent["kind"], by: string, note: string) => void,
): void {
  for (let step = 0; step < 60; step++) {
    for (const state of ["running", "done"] as const) {
      const line = { id: `r${run}s${step}`, tool: "Edit", label: "Edit a file", state };
      add("step", "agent", encodeStep(line));
    }
  }
  for (let said = 0; said < 20; said++) add("said", "agent", `words ${said}`);
}

/**
 * The events of `runs` runs on one thread: each run has 60 steps (a start line and an end line)
 * and 20 spoken lines, then the owner replies once.
 */
function runsOf(id: string, runs: number): NamedEvent[] {
  const events: NamedEvent[] = [];
  let tick = 0;
  const add = (kind: FeedbackEvent["kind"], by: string, note: string) => {
    tick += 1;
    const at = new Date(Date.UTC(2026, 11, 1) + tick * 1_000).toISOString();
    const name = `${at.replaceAll(/[-:.]/g, "")}-${kind}-${String(tick).padStart(6, "0")}.json`;
    events.push({ event: { id, kind, by, note, at, generation: 0 }, name });
  };
  for (let run = 0; run < runs; run++) {
    writeRun(run, add);
    add("replied", "owner", `reply ${run}`);
  }
  return events;
}

Deno.test("compact: nothing is chosen while the thread is under its limit", () => {
  assertEquals(chooseCompaction(runsOf("fb-1", 3), LIMIT), []);
  assertEquals(chooseCompaction([], LIMIT), []);
});

Deno.test("compact: 30 runs are brought under the target and every owner reply stays", () => {
  const events = runsOf("fb-1", 30);
  assert(events.length > LIMIT);
  const doomed = new Set(chooseCompaction(events, LIMIT));
  const kept = events.filter((entry) => !doomed.has(entry.name));
  assert(kept.length <= Math.floor(LIMIT * COMPACT_TO), `kept ${kept.length}`);
  assertEquals(kept.filter((entry) => entry.event.kind === "replied").length, 30);
  // The newest run's finished steps are kept before older work is.
  assert(kept.some((entry) => entry.event.note.includes("r29s59")));
});

Deno.test("compact: a hostile step line and unrelated kinds are never chosen by mistake", () => {
  const events = runsOf("fb-1", 30);
  const base = events[0]?.event;
  assert(base !== undefined);
  const odd: NamedEvent[] = [
    { event: { ...base, kind: "step", note: "not json {" }, name: "a-odd.json" },
    { event: { ...base, kind: "claimed", note: "" }, name: "claim-0.json" },
    { event: { ...base, kind: "noted", note: "__proto__" }, name: "b-noted.json" },
  ];
  const doomed = new Set(chooseCompaction([...odd, ...events], LIMIT));
  assert(!doomed.has("claim-0.json"));
  assert(!doomed.has("b-noted.json"));
});

Deno.test("store: a thread filled by 30 runs still accepts a note", async () => {
  const { store, done } = await temporaryStore();
  try {
    const { id } = await store.add(capture());
    const folder = join(store.root, "events", id);
    await Deno.mkdir(folder, { recursive: true });
    for (const { event, name } of runsOf(id, 30)) {
      await Deno.writeTextFile(join(folder, name), JSON.stringify(event));
    }
    assert((await store.get(id)).eventCount > LIMIT);
    const after = await store.addToThread(id, "noted", "agent", "still here");
    assert(after.eventCount <= LIMIT);
    assertEquals(after.history.at(-1)?.text, "still here");
  } finally {
    await done();
  }
});

Deno.test("store: a thread full of owner replies, which are never removed, still refuses", async () => {
  const { store, done } = await temporaryStore();
  try {
    const { id } = await store.add(capture());
    const folder = join(store.root, "events", id);
    await Deno.mkdir(folder, { recursive: true });
    for (let index = 0; index < LIMIT; index++) {
      const at = new Date(Date.UTC(2026, 11, 1) + index * 1_000).toISOString();
      const event = { id, kind: "replied", by: "owner", note: `r${index}`, at, generation: 0 };
      await Deno.writeTextFile(join(folder, `${index}.json`), JSON.stringify(event));
    }
    await assertRejects(() => store.addToThread(id, "noted", "agent", "x"), LimitExceededError);
  } finally {
    await done();
  }
});
