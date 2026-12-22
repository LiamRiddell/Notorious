/**
 * @module
 * The feed of what Code Mode runs are doing (#3559): runs begin, write lines and end; the feed keeps
 * at most MAX_RUNS, cuts text and id lists, ignores a run that left, and tells its listeners.
 * Hostile: prototype words as the agent name, a name and lines of surrogate pairs cut mid-pair,
 * more block ids than the limit and a run that writes after it ended.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  MAX_ACTIVITY_TEXT,
  MAX_DIFFERENCE_IDS,
  MAX_ID_UNITS,
  MAX_RUNS,
  RunActivityFeed,
} from "../module.ts";

Deno.test("run activity: a run counts its lines, keeps the last and ends once", async () => {
  const feed = new RunActivityFeed(20);
  try {
    let told = 0;
    feed.onChange(() => told += 1);
    const run = feed.start("Rae");
    run.line("a");
    run.line("b");
    run.end("done");
    run.line("late");
    run.end("failed");
    assertEquals(feed.view().map((entry) => [entry.phase, entry.lines, entry.lastLine]), [[
      "done",
      2,
      "b",
    ]]);
    // The start went at once; the lines and the end are told as one when the gap ends.
    assertEquals(told, 1);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assertEquals(told, 2);
  } finally {
    feed.close();
  }
});

Deno.test("run activity: a run that is dropped leaves at once and takes nothing more", () => {
  const feed = new RunActivityFeed();
  const run = feed.start("Rae");
  run.drop();
  run.line("x");
  run.end("done");
  run.drop();
  assertEquals(feed.view(), []);
  feed.close();
});

Deno.test("run activity: at most MAX_RUNS are kept, the oldest first to go", () => {
  const feed = new RunActivityFeed();
  try {
    for (let run = 0; run < MAX_RUNS + 3; run += 1) feed.start(`agent ${run}`);
    const names = feed.view().map((entry) => entry.agent);
    assertEquals(names.length, MAX_RUNS);
    assertEquals(names[0], "agent 3");
  } finally {
    feed.close();
  }
});

Deno.test("run activity: hostile: names, lines and id lists are cut, prototype words stay plain text", () => {
  const feed = new RunActivityFeed();
  try {
    const long = "\u{1F600}".repeat(MAX_ACTIVITY_TEXT + 50);
    const run = feed.start(long);
    run.line(long);
    const ids = Array.from(
      { length: MAX_DIFFERENCE_IDS + 40 },
      (_, index) => `b${index}`.repeat(30),
    );
    run.end("preview", { board: "x".repeat(100), added: ids, changed: [], removed: ids });
    const [only] = feed.view();
    assertEquals((only?.agent ?? "").length, MAX_ACTIVITY_TEXT);
    assertEquals((only?.lastLine ?? "").length, MAX_ACTIVITY_TEXT);
    assertEquals(only?.preview?.added.length, MAX_DIFFERENCE_IDS);
    assert((only?.preview?.added[0]?.length ?? 99) <= MAX_ID_UNITS);
    assertEquals(only?.preview?.board?.length, MAX_ID_UNITS);
    for (const word of PROTOTYPE_WORDS) feed.start(word);
    assert(feed.view().every((entry) => typeof entry.agent === "string"));
  } finally {
    feed.close();
  }
});

Deno.test("run activity: close forgets every run and tells nobody", () => {
  const feed = new RunActivityFeed();
  let told = 0;
  feed.onChange(() => told += 1);
  feed.start("Rae").end("done");
  const before = told;
  feed.close();
  assertEquals([feed.view(), told], [[], before]);
});

Deno.test("run activity: a flood of lines is told in a bounded number of notices and the last state is sent", async () => {
  const feed = new RunActivityFeed(25);
  try {
    let told = 0;
    let last = -1;
    feed.onChange(() => {
      told += 1;
      last = feed.view()[0]?.lines ?? -1;
    });
    const run = feed.start("Rae");
    for (let line = 0; line < 1_000; line += 1) run.line(`line ${line}`);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert(told <= 5, `told ${told} times`);
    assertEquals(last, 1_000, "the final count was sent");
  } finally {
    feed.close();
  }
});

Deno.test("run activity: a window sees its own vault in full, an unbound run as counts only, another vault's not at all", () => {
  const feed = new RunActivityFeed(0);
  try {
    // Three runs: one in the window's vault, one in another vault, one whose vault is not known.
    const mine = feed.start("Rae", "vault-a");
    mine.line("secret of a");
    mine.end("preview", { board: "b", added: ["x"], changed: [], removed: [] });
    const other = feed.start("Sam", "vault-b");
    other.line("secret of b");
    const unbound = feed.start("Kit", null);
    unbound.line("who knows");
    unbound.end("preview", { board: "b", added: ["y"], changed: [], removed: [] });
    const seen = feed.view("vault-a");
    assertEquals(seen.map((entry) => entry.agent), ["Rae", "Kit"]);
    assertEquals(seen[0]?.lastLine, "secret of a");
    assertEquals(seen[0]?.preview?.added, ["x"]);
    assertEquals([seen[1]?.lastLine, seen[1]?.lines, seen[1]?.phase, seen[1]?.preview], [
      "",
      1,
      "preview",
      undefined,
    ]);
    assertEquals(feed.view(null).map((entry) => entry.agent), ["Kit"]);
    assert(!JSON.stringify(seen).includes("vault-"), "no vault id reaches the page");
  } finally {
    feed.close();
  }
});

Deno.test("run activity: a listener that throws does not skip the others or the gap timer", async () => {
  const feed = new RunActivityFeed(20);
  try {
    let told = 0;
    feed.onChange(() => {
      throw new TypeError("listener failed");
    });
    feed.onChange(() => told += 1);
    const run = feed.start("Rae");
    run.line("a");
    assertEquals(told, 1);
    // The gap timer still ran, so the line is told when the gap ends.
    await new Promise((resolve) => setTimeout(resolve, 80));
    assertEquals(told, 2);
  } finally {
    feed.close();
  }
});
