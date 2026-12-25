import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { seededRandom } from "@notorious/model";
import {
  lastAtOrBefore,
  readCommitMessage,
  spliceBetween,
  TEXT_CHECKPOINT,
  TextTrack,
  threadOf,
  ValueTrack,
} from "../module.ts";
import { FACE } from "./replayFixture.ts";

Deno.test("replay tracks: the last entry at or before a point", () => {
  const indexes = [0, 3, 3, 7, 12];
  assertEquals(lastAtOrBefore(indexes, -1), -1);
  assertEquals(lastAtOrBefore(indexes, 0), 0);
  assertEquals(lastAtOrBefore(indexes, 3), 2, "the later of two equal entries");
  assertEquals(lastAtOrBefore(indexes, 6), 2);
  assertEquals(lastAtOrBefore(indexes, 1e15), 4);
  assertEquals(lastAtOrBefore([], 5), -1);
});

Deno.test("replay tracks: a value track answers any point, null when absent", () => {
  const track = new ValueTrack<string>();
  track.add(2, "a");
  track.add(5, null);
  track.add(8, "b");
  track.add(8, "c");
  assertEquals([1, 2, 4, 5, 7, 8, 100].map((point) => track.at(point)), [
    null,
    "a",
    "a",
    null,
    null,
    "c",
    "c",
  ]);
  assertEquals(track.values(), ["a", null, "c"]);
});

Deno.test("replay tracks: a value track's last value is null before the first and once gone", () => {
  const track = new ValueTrack<string>();
  assertEquals(track.last(), null);
  track.add(2, "a");
  assertEquals(track.last(), "a");
  track.add(5, null);
  assertEquals(track.last(), null);
});

Deno.test("replay tracks: a splice turns one text into another, surrogates and all", () => {
  const random = seededRandom(11);
  const pieces = ["a", FACE, "\u0430", "\uD800", "", "x".repeat(50), "<script>", "\n"];
  const make = () =>
    Array.from({ length: Math.floor(random() * 8) }, () => pieces[Math.floor(random() * 8)]).join(
      "",
    );
  for (let round = 0; round < 500; round++) {
    const before = make();
    const after = make();
    const splice = spliceBetween(before, after);
    const applied = before.slice(0, splice.at) + splice.insert +
      before.slice(splice.at + splice.remove);
    assertEquals(applied, after);
    assertEquals(splice.remove >= 0 && splice.at >= 0, true);
  }
  assertEquals(spliceBetween("aaa", "aaaa"), { at: 3, remove: 0, insert: "a" });
  assertEquals(spliceBetween("", ""), { at: 0, remove: 0, insert: "" });
});

Deno.test("replay tracks: a text track reads every point back, through its checkpoints", () => {
  const track = new TextTrack();
  const texts: string[] = [];
  let text = "start";
  for (let i = 0; i < TEXT_CHECKPOINT * 4; i++) {
    text = i % 7 === 0 ? text.slice(1) : `${text.slice(0, i % 5)}${i}${FACE}${text.slice(i % 5)}`;
    track.add(i * 2, text);
    texts.push(text);
  }
  assertEquals(track.at(-1), "");
  for (let i = 0; i < texts.length; i++) {
    assertEquals(track.at(i * 2), texts[i]);
    assertEquals(track.at(i * 2 + 1), texts[i], "between edits the text stands");
  }
  // Backwards too, past the cache.
  for (let i = texts.length - 1; i >= 0; i--) assertEquals(track.at(i * 2), texts[i]);
  assertEquals(track.editedBetween(0, 1), false);
  assertEquals(track.editedBetween(1, 2), true);
  for (const edge of TEXT_EDGES) {
    const edges = new TextTrack();
    edges.add(0, edge);
    edges.add(1, `${edge}${edge}`);
    edges.add(2, "");
    assertEquals([edges.at(0), edges.at(1), edges.at(2)], [edge, `${edge}${edge}`, ""]);
  }
});

Deno.test("commit messages: the actor's own shape reads back, anything else is no author", () => {
  // The actor's own message reads back; everything else, hostile or old, is no author.
  const actor = JSON.stringify({ author: { kind: "agent", name: "Research agent" }, note: "tidy" });
  assertEquals(readCommitMessage(actor), {
    author: { kind: "agent", name: "Research agent" },
    note: "tidy",
    thread: null,
  });
  const nothing = { author: null, note: null, thread: null };
  for (
    const message of [
      null,
      "",
      "board.created",
      "{",
      "[]",
      "null",
      "{}",
      `{"__proto__":{"author":{"kind":"agent","name":"x"}}}`,
      JSON.stringify({ author: { kind: "admin", name: "x" } }),
      JSON.stringify({ author: { kind: "agent", name: "" } }),
      JSON.stringify({ author: "agent" }),
      `{"author":{"kind":"agent","name":"x"},"note":"${"y".repeat(5_000)}"}`,
    ]
  ) {
    assertEquals(readCommitMessage(message), nothing, String(message).slice(0, 40));
  }
  const spoofed = readCommitMessage(
    JSON.stringify({ author: { kind: "person", name: "\u202Eevil\u0000 \u200B" }, note: 7 }),
  );
  assertEquals(spoofed, { author: { kind: "person", name: "evil" }, note: null, thread: null });
  const long = readCommitMessage(
    JSON.stringify({ author: { kind: "agent", name: "n".repeat(200) }, note: "z".repeat(900) }),
  );
  assertEquals([long.author?.name.length, long.note?.length], [80, 500]);
});

Deno.test("commit messages: the thread a change belongs to reads back, and nothing else does", () => {
  const author = { kind: "agent", name: "Planner" } as const;
  const threaded = JSON.stringify({ author, note: null, thread: "t-1_A" });
  assertEquals(readCommitMessage(threaded).thread, "t-1_A");
  // A thread that is not an id (too long, another shape, a hidden character) reads as none,
  // and leaves the author and note as they were.
  for (
    const thread of [
      "",
      "x".repeat(65),
      "a b",
      "t\u200B1",
      7,
      null,
      ["t1"],
      { id: "t1" },
      "<b>t</b>",
    ]
  ) {
    const read = readCommitMessage(JSON.stringify({ author, note: "n", thread }));
    assertEquals(read, { author, note: "n", thread: null }, String(thread));
  }
  // Prototype-shaped thread ids are ordinary ids here: they are only ever compared as text.
  for (const word of PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word))) {
    assertEquals(
      readCommitMessage(JSON.stringify({ author, note: null, thread: word })).thread,
      word,
    );
  }
  assertEquals(readCommitMessage(`{"__proto__":{"thread":"t1"}}`).thread, null);
});

Deno.test("commit messages: threadOf takes only a thread id", () => {
  assertEquals(threadOf("abc"), "abc");
  assertEquals(threadOf("a".repeat(64)), "a".repeat(64));
  assertEquals([threadOf("a".repeat(65)), threadOf(""), threadOf(undefined)], [null, null, null]);
});

Deno.test("replay tracks: edge: a commit author's name is cut between whole characters", () => {
  // The cut is at 80 UTF-16 units, the activity's author limit (#842): an emoji that would end
  // at 81 is left out whole rather than kept past the limit or split.
  const name = `${"n".repeat(79)}\u{1F916}tail`;
  const read = readCommitMessage(
    JSON.stringify({ author: { kind: "agent", name }, note: "a\uD800b" }),
  );
  assertEquals(read.author?.name, "n".repeat(79));
  const fits = readCommitMessage(
    JSON.stringify({ author: { kind: "agent", name: `${"n".repeat(78)}\u{1F916}tail` } }),
  );
  assertEquals(fits.author?.name, `${"n".repeat(78)}\u{1F916}`);
  // Half of a broken character is taken out of the note rather than shown.
  assertEquals(read.note, "ab");
});
