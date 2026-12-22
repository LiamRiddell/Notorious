/**
 * @module
 * The board for screen readers (#229): the mirror names each block by its title or first line,
 * describes its kind, its place in its frame, who holds it and whether it is collapsed, at most
 * 50 at once; the words for a selection, a move, the zoom and people coming and going; and the
 * announcer saying at most one thing each half second, the latest of each kind. Hostile: script-
 * shaped and direction-overriding titles, 100,000 letters, prototype names, a 10,000 block board.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { ANNOUNCE_GAP, type AnnounceClock, Announcer } from "../src/boardAnnouncer.ts";
import {
  blockName,
  changeWords,
  countedChange,
  countWords,
  MIRROR_LIMIT,
  MIRROR_NAME,
  MIRROR_TEXT,
  mirrorOf,
  peerWords,
  plainText,
  roleOf,
  selectionWords,
  zoomWords,
} from "../src/boardMirror.ts";

/**
 * A block with its defaults.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: fields.id,
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A frame named Planning holding three stickies in a row, and a note beside it.
 */
const BOARD: readonly SceneBlock[] = [
  block({ id: "f", kind: "frame", title: "Planning", w: 1000, h: 400 }),
  block({ id: "a", parent: "f", x: 10, y: 10, text: "Buy tickets\nfor the train" }),
  block({ id: "b", parent: "f", x: 210, y: 10, text: "Pack", locked: true }),
  block({
    id: "c",
    parent: "f",
    x: 410,
    y: 10,
    text: "Book",
    collapsed: true,
    lockedBy: { kind: "agent", name: "Research agent" },
  }),
  block({ id: "n", kind: "note", x: 1200, y: 0, title: "Budget" }),
];

Deno.test("mirror: each block named, its kind, its place in its frame, who holds it", () => {
  const mirror = mirrorOf(BOARD, ["b"]);
  const pack = mirror.entries.find((entry) => entry.id === "b");
  assertEquals(pack?.role, "sticky");
  assertEquals(pack?.name, "Sticky, Pack");
  assertEquals(pack?.description, "2 of 3 in Planning, Locked");
  assertEquals(mirror.active, pack?.domId);
  const book = mirrorOf(BOARD, ["c"]).entries.find((entry) => entry.id === "c");
  assertEquals(book?.description, "3 of 3 in Planning, Locked by Research agent, Collapsed");
  // A block's name is its title, else its first line with words in it.
  assertEquals(mirror.entries.find((entry) => entry.id === "a")?.name, "Sticky, Buy tickets");
  // Nothing selected: the top of the board, with nothing pointed at.
  const top = mirrorOf(BOARD, []);
  assertEquals(top.entries.map((entry) => entry.id), ["f", "n"]);
  assertEquals(top.entries[1]?.description, "2 of 2 on the board");
  assertEquals(top.active, null);
  assertEquals(roleOf("frame"), "frame");
  assertEquals(roleOf("hologram"), "item");
});

Deno.test("mirror: at most 50 at once, round the selected block, ids from the mirror alone", () => {
  const many = Array.from(
    { length: 10_000 },
    (_, at) =>
      block({ id: `s${at}`, x: (at % 100) * 120, y: Math.floor(at / 100) * 120, text: `n${at}` }),
  );
  const started = performance.now();
  const mirror = mirrorOf(many, ["s5000", "s1", "s9999"]);
  const spent = performance.now() - started;
  assert(mirror.entries.length <= MIRROR_LIMIT, String(mirror.entries.length));
  assertFasterThan(spent, 200, `${spent} ms`);
  const ids = mirror.entries.map((entry) => entry.id);
  assert(ids.includes("s9999") && ids.includes("s1"), "the rest of the selection");
  assertEquals(mirror.active, mirror.entries.find((entry) => entry.id === "s9999")?.domId);
  assert(mirror.entries.every((entry, at) => entry.domId === `board-mirror-${at}`));
});

Deno.test("hostile: script-shaped, reversed and endless titles are plain text, cut short", () => {
  const script = block({ id: "x", title: "<img src=x onerror=alert(1)>" });
  assertEquals(blockName(script), "<img src=x onerror=alert(1)>", "kept as text, drawn as text");
  // Direction overrides and controls are taken out, so a name reads as it is.
  assertEquals(plainText("gnp.‮exe\u0000 ⁦x⁩"), "gnp.exe x");
  const long = plainText("a".repeat(100_000));
  assertEquals([...long].length, MIRROR_TEXT);
  assert(long.endsWith("…"));
  assertEquals(plainText(undefined), "");
  assertEquals(plainText(5), "");
  // Empty and whitespace names fall back to the kind's noun.
  assertEquals(blockName(block({ id: "e", title: " ‏ ", text: "\n\n" })), "Sticky");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(mirrorOf(BOARD, [word]).active, null, word);
    assertEquals(blockName(block({ id: word, title: word })), word);
  }
});

Deno.test("words: a selection, a move, the zoom, and people coming and going", () => {
  const [, tickets, pack] = BOARD;
  assertEquals(
    selectionWords(tickets === undefined ? [] : [tickets], 0, 0),
    "Sticky, Buy tickets, selected",
  );
  assertEquals(selectionWords([], 1, 0), "Line selected");
  assertEquals(selectionWords(BOARD.slice(1, 4), 0, 1), "3 blocks selected");
  assertEquals(selectionWords(BOARD.slice(1, 3), 2, 1), "4 items selected");
  assertEquals(selectionWords([], 3, 0), "3 lines selected");
  assertEquals(selectionWords([], 0, 2), "Selection cleared");
  assertEquals(selectionWords([], 0, 0), null);
  const boxes = new Map(BOARD.map((each) => [each.id, each]));
  assertEquals(changeWords(boxes, BOARD), null);
  assertEquals(changeWords(boxes, pack === undefined ? [] : [{ ...pack, x: 999 }]), "Moved");
  assertEquals(changeWords(boxes, pack === undefined ? [] : [{ ...pack, w: 300 }]), "Resized");
  assertEquals(changeWords(boxes, BOARD.map((each) => ({ ...each, y: 5 }))), "5 blocks moved");
  assertEquals(zoomWords(1.5), "Zoom 150%");
  assertEquals(zoomWords(Number.NaN), null);
  assertEquals(zoomWords(-1), null);
  const ayo = { session: "s1", name: "Ayo" };
  const mira = { session: "s2", name: "Mira‮" };
  assertEquals(peerWords([ayo], [mira]), ["Mira joined", "Ayo left"]);
  assertEquals(peerWords([], [{ session: "s3", name: "  " }]), ["Someone joined"]);
});

/**
 * A clock the test moves by hand.
 */
function handClock(): AnnounceClock & { advance(ms: number): void } {
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  return {
    now: () => now,
    later: (run, delay) => {
      const timer = { at: now + delay, run };
      timers.push(timer);
      return () => void (timers = timers.filter((each) => each !== timer));
    },
    advance(ms) {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);
      for (const timer of due) timer.run();
    },
  };
}

Deno.test("announcer: at most one each half second, the latest of each kind", () => {
  const clock = handClock();
  const said: string[] = [];
  const announcer = new Announcer((text) => said.push(text), clock);
  announcer.say("selection", "Sticky, A, selected");
  announcer.say("selection", "Sticky, B, selected");
  announcer.say("people", "Ayo joined");
  announcer.say("selection", "Sticky, C, selected");
  assertEquals(said, ["Sticky, A, selected"]);
  clock.advance(ANNOUNCE_GAP);
  assertEquals(said, ["Sticky, A, selected", "Ayo joined. Sticky, C, selected"]);
  // The zoom is said once it has settled.
  announcer.zoomed("Zoom 110%");
  clock.advance(100);
  announcer.zoomed("Zoom 150%");
  clock.advance(ANNOUNCE_GAP);
  assertEquals(said.at(-1), "Zoom 150%");
  // Nothing empty is said, and nothing after stop.
  announcer.say("change", null);
  announcer.say("change", "");
  announcer.stop();
  announcer.zoomed("Zoom 200%");
  announcer.stop();
  clock.advance(ANNOUNCE_GAP * 4);
  assertEquals(said.length, 3);
});

Deno.test("mirror: a frame says how many blocks it holds, and a block the find matched says which match it is (#1888)", () => {
  const top = mirrorOf(BOARD, []);
  assertEquals(top.entries[0]?.name, "Frame, Planning, 3 blocks");
  assertEquals(top.entries[0]?.description, "1 of 2 on the board");
  // One block in a frame reads in the singular.
  const lone = [block({ id: "g", kind: "frame", title: "Lone" }), block({ id: "x", parent: "g" })];
  assertEquals(mirrorOf(lone, []).entries[0]?.name, "Frame, Lone, 1 block");
  // The find bar's matches, in its order: the second block is match 1 of 2, the first match 2 of 2.
  const found = mirrorOf(BOARD, ["a"], undefined, undefined, { matches: ["b", "a"] });
  assertEquals(
    found.entries.find((entry) => entry.id === "a")?.description,
    "1 of 3 in Planning, Search match 2 of 2",
  );
  assertEquals(
    found.entries.find((entry) => entry.id === "b")?.description,
    "2 of 3 in Planning, Locked, Search match 1 of 2",
  );
  // A block that was not matched says nothing of the search, and a closed bar says none.
  const beside = mirrorOf(BOARD, ["n"], undefined, undefined, { matches: ["a"] });
  assertEquals(
    beside.entries.find((entry) => entry.id === "n")?.description,
    "2 of 2 on the board",
  );
  assertEquals(
    mirrorOf(BOARD, ["a"], undefined, undefined, null).entries.find((entry) => entry.id === "a")
      ?.description,
    "1 of 3 in Planning",
  );
});

Deno.test("mirror: hostile finds and nesting say nothing wrong and never throw (#1888)", () => {
  // Ids that are prototype names, matches naming blocks that are gone, and a match list far larger
  // than the board.
  const many = Array.from({ length: 10_000 }, (_, at) => `m${at}`);
  for (const id of ["__proto__", "constructor", "toString", ...many]) {
    const mirror = mirrorOf(BOARD, ["a"], undefined, undefined, { matches: [id, "a"] });
    assert(mirror.entries.length > 0);
  }
  const started = performance.now();
  mirrorOf(BOARD, ["a"], undefined, undefined, { matches: many });
  assertFasterThan(performance.now() - started, 200, "a long match list stays quick");
  // A block whose parent is itself or missing holds nothing and breaks nothing.
  const odd = [block({ id: "p", parent: "p" }), block({ id: "q", parent: "gone" })];
  assert(mirrorOf(odd, ["p"]).entries.length >= 1);
  for (const word of PROTOTYPE_WORDS) {
    assert(mirrorOf([block({ id: word, parent: word })], [word]).entries.length >= 1);
  }
});

Deno.test("announcer: a counted value is said once it has settled, never for each key (#1888)", () => {
  const clock = handClock();
  const said: string[] = [];
  const announcer = new Announcer((text) => said.push(text), clock);
  // A run of keys, each a tenth of a second after the one before, says nothing until it stops.
  for (let lines = 10; lines < 20; lines++) {
    announcer.settled("count", `Budget, ${lines} lines`);
    clock.advance(100);
  }
  assertEquals(said, []);
  clock.advance(ANNOUNCE_GAP);
  assertEquals(said, ["Budget, 19 lines"]);
  // An empty or null count cancels the one waiting.
  announcer.settled("count", "Budget, 20 lines");
  announcer.settled("count", null);
  clock.advance(ANNOUNCE_GAP * 2);
  assertEquals(said.length, 1);
  announcer.settled("count", "Budget, 21 lines");
  announcer.settled("count", "");
  clock.advance(ANNOUNCE_GAP * 2);
  assertEquals(said.length, 1);
  // Nothing is said after stop.
  announcer.settled("count", "Budget, 22 lines");
  announcer.stop();
  clock.advance(ANNOUNCE_GAP * 2);
  assertEquals(said.length, 1);
});

Deno.test("announcer: a settled count and a selection do not replace each other", () => {
  const clock = handClock();
  const said: string[] = [];
  const announcer = new Announcer((text) => said.push(text), clock);
  announcer.settled("count", "Budget, 12 lines");
  announcer.say("selection", "Sticky, A, selected");
  clock.advance(ANNOUNCE_GAP);
  assertEquals(said.join(" | "), "Sticky, A, selected | Budget, 12 lines");
});

Deno.test("countWords: a note says its lines, a frame its blocks, a block with no count nothing (#1888)", () => {
  const note = block({ id: "n", kind: "note", title: "Budget", text: "a\nb\nc" });
  const frame = block({ id: "f", kind: "frame", title: "Planning", w: 600, h: 400 });
  const inside = [block({ id: "i1", parent: "f" }), block({ id: "i2", parent: "f" })];
  const all = [note, frame, ...inside];
  assertEquals(countWords(note, all), "Note, Budget, 3 lines");
  assertEquals(countWords(frame, all), "Frame, Planning, 2 blocks");
  assertEquals(countWords(inside[0] ?? note, all), "");
  assertEquals(countWords({ ...frame, title: "" }, [frame]), "");
});

Deno.test("countWords: hostile names are plain and cut, and prototype ids hold nothing", () => {
  const long = block({ id: "n", kind: "note", title: "q".repeat(10_000), text: "a" });
  const cut = countWords(long, [long]);
  assert([...cut].length <= MIRROR_NAME);
  // The cut takes from the name, never the count that follows it.
  assert(cut.startsWith("Note, qqq") && cut.endsWith("…, 1 line"), cut.slice(-20));
  const bidi = block({ id: "n", kind: "note", title: "\u202Ex\u200By", text: "a" });
  assertEquals(countWords(bidi, [bidi]), "Note, xy, 1 line");
  for (const word of PROTOTYPE_WORDS) {
    const named = block({ id: word, kind: "frame", title: word });
    assertEquals(
      countWords(named, [named, block({ id: "c", parent: word })]),
      `Frame, ${word}, 1 block`,
    );
  }
});

Deno.test("countedChange: only a change to the same block's count is said (#1888)", () => {
  const note = block({ id: "n", kind: "note", title: "Budget", text: "a\nb" });
  const longer = { ...note, text: "a\nb\nc" };
  const first = countedChange(null, note, [note]);
  assertEquals(first, { now: { id: "n", words: "Note, Budget, 2 lines" }, say: null });
  const same = countedChange(first.now, note, [note]);
  assertEquals(same.say, null);
  const grew = countedChange(first.now, longer, [longer]);
  assertEquals(grew, {
    now: { id: "n", words: "Note, Budget, 3 lines" },
    say: "Note, Budget, 3 lines",
  });
  // Another block, or none, says nothing and forgets.
  const other = block({ id: "m", kind: "note", title: "Plan", text: "x" });
  assertEquals(countedChange(first.now, other, [other]).say, null);
  assertEquals(countedChange(first.now, undefined, []), { now: null, say: null });
  // A frame with a 10,000 letter title still says its kind and its count, cut within the limit.
  const huge = block({ id: "h", kind: "frame", title: "z".repeat(10_000) });
  const small = [huge, block({ id: "k1", parent: "h" })];
  const bigger = [...small, block({ id: "k2", parent: "h" })];
  const looked = countedChange(null, huge, small);
  assert([...(looked.now?.words ?? "")].length <= MIRROR_NAME);
  const grown = countedChange(looked.now, huge, bigger);
  assert([...(grown.say ?? "")].length <= MIRROR_NAME, "the cut words");
  assert(grown.say?.startsWith("Frame, zzz") && grown.say.endsWith("…, 2 blocks"), grown.say ?? "");
  // A block that counts nothing says nothing whatever changes.
  const plain = block({ id: "p", kind: "sticky" });
  const was = countedChange(null, plain, [plain]);
  assertEquals(countedChange(was.now, { ...plain, text: "hello" }, [plain]).say, null);
});
