/**
 * @module
 * The navigation panel's search of notes (#3983): the query cut to what the core reads, the two
 * calls it makes (`search.query` then `search.describe`), the rows matched to boards that still
 * exist, the Notes group in each phase of the ask, and a late answer for old words dropped. Text
 * from a board is only text, and a board that is gone never makes a row that cannot open.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  MAX_SEARCH_DESCRIBED,
  MAX_SEARCH_QUERY,
  MAX_SEARCH_QUERY_WORDS,
} from "@notorious/protocol";
import { Bridge } from "../src/bridge.ts";
import type { NavSnapshot } from "../src/navModel.ts";
import {
  NOTE_ROWS,
  type NoteHit,
  noteRows,
  NOTES_OFF,
  notesQuery,
  type NotesView,
  notesWords,
  searchNotesThroughCore,
} from "../src/navigationNotes.ts";
import { beginNotesAsk, NOTES_REST_MS, type NotesLater } from "../src/navigationNotesHook.ts";
import { isChoosable, searchItems, WAITING_NOTE_ROWS } from "../src/navigationPanelModel.ts";
import type { TreeEntry } from "../src/types.ts";
import { fakeCore } from "./fakeCore.ts";

const DOCUMENT = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";

/**
 * A board whose document is `document`.
 */
function board(id: string, name: string, document: string | null): TreeEntry {
  return { id, kind: "board", name, parent: null, index: 0, documentId: document };
}

const ENTRIES = [board("2@1", "Week plan", DOCUMENT), board("3@1", "Leeds trip", OTHER)];

/**
 * The vault with `ENTRIES`.
 */
const SNAPSHOT: NavSnapshot = {
  entries: ENTRIES,
  board: null,
  vault: { id: "v1", name: "My vault" },
  recent: [],
  elsewhere: [],
};

/**
 * A hit as `search.describe` answers it.
 */
function hit(id: string, snippet: string, title = "", document = DOCUMENT): NoteHit {
  return { board: document, id, title, snippet };
}

/**
 * A view in `phase` holding `hits`.
 */
function view(phase: NotesView["phase"], hits: readonly NoteHit[] = [], reading = 0): NotesView {
  return { phase, hits, reading };
}

Deno.test("notesQuery: trimmed, cut by characters to what the core reads, empty when blank", () => {
  assertEquals(notesQuery("  invoice  "), "invoice");
  assertEquals(notesQuery("   "), "");
  assertEquals([...notesQuery("\u{1F600}".repeat(MAX_SEARCH_QUERY + 50))].length, MAX_SEARCH_QUERY);
  assertEquals(notesQuery("\u{1F600}".repeat(MAX_SEARCH_QUERY + 1)).includes("\uFFFD"), false);
});

Deno.test("notesWords: the query's words, at most as many as the index reads, each cut", () => {
  assertEquals(notesWords("send  invoice"), ["send", "invoice"]);
  assertEquals(notesWords(""), []);
  assertEquals(notesWords("a ".repeat(40)).length, MAX_SEARCH_QUERY_WORDS);
  assertEquals(notesWords("x".repeat(200))[0]?.length, 64);
  for (const word of PROTOTYPE_WORDS) assertEquals(notesWords(word), [word]);
});

Deno.test("searchNotesThroughCore: asks the vault, then describes the hits it found", async () => {
  // The core answers the query with one hit, then the describe with the line around the words.
  const core = fakeCore({
    answer: (method) =>
      Promise.resolve(
        method === "search.query"
          ? {
            total: 1,
            words: ["invoice"],
            hits: [{ id: "n1", board: DOCUMENT, kind: "note", score: 1 }],
            reading: 2,
            savedIndexOff: false,
          }
          : { hits: [{ board: DOCUMENT, id: "n1", title: "", snippet: "send invoice #1042" }] },
      ),
  });
  const answer = await searchNotesThroughCore(new Bridge(core.bindings, { firstId: 1 }))(
    " invoice ",
  );
  assertEquals(answer, { hits: [hit("n1", "send invoice #1042")], reading: 2 });
  assertEquals(core.sent[0], {
    type: "request",
    id: 1,
    method: "search.query",
    params: { query: "invoice", limit: NOTE_ROWS, kinds: null, boards: null },
  });
  assertEquals(core.sent[1], {
    type: "request",
    id: 2,
    method: "search.describe",
    params: { hits: [{ board: DOCUMENT, id: "n1" }], words: ["invoice"] },
  });
});

Deno.test("searchNotesThroughCore: no hits asks nothing more, and a blank query asks nothing", async () => {
  const core = fakeCore({
    answer: () =>
      Promise.resolve({ total: 0, hits: [], words: [], reading: 0, savedIndexOff: false }),
  });
  const search = searchNotesThroughCore(new Bridge(core.bindings, { firstId: 1 }));
  assertEquals(await search("zzz"), { hits: [], reading: 0 });
  assertEquals(core.sent.length, 1, "only the query was sent");
  assertEquals(await search("   "), { hits: [], reading: 0 });
  assertEquals(core.sent.length, 1, "a blank query is never sent");
  assert(NOTE_ROWS <= MAX_SEARCH_DESCRIBED);
});

Deno.test("searchNotesThroughCore: a refusal from the core reaches the caller", async () => {
  const core = fakeCore({ answer: () => Promise.reject(new Error("closed")) });
  await assertRejects(() => searchNotesThroughCore(new Bridge(core.bindings))("x"));
});

Deno.test("noteRows: a row for each hit on a board the vault lists, with the board to open", () => {
  const rows = noteRows([hit("a", "first line"), hit("b", "on Leeds", "", OTHER)], ENTRIES);
  assertEquals(rows.map((row) => [row.board.name, row.block, row.text]), [
    ["Week plan", "a", "first line"],
    ["Leeds trip", "b", "on Leeds"],
  ]);
});

Deno.test("noteRows: leaves out a board that is gone, a board with no document and a hit with no words", () => {
  const rows = noteRows([
    hit("a", "kept"),
    hit("gone", "board deleted", "", "01JB8Q0000000000000000GONE"),
    hit("empty", "   ", "  "),
    hit("title", "", "A title"),
  ], [...ENTRIES, board("4@1", "Pending", null)]);
  assertEquals(rows.map((row) => row.text), ["kept", "A title"]);
});

Deno.test("noteRows: text shaped like script or a prototype name is kept as plain text, ids are not trusted", () => {
  const script = "<img src=x onerror=alert(1)> \u202Eevil";
  const rows = noteRows(
    [hit("a", script), ...PROTOTYPE_WORDS.map((word) => hit(word, word))],
    ENTRIES,
  );
  assertEquals(rows[0]?.text, script);
  assertEquals(rows.length, 1 + PROTOTYPE_WORDS.length);
  assertEquals(noteRows([hit("a", "x", "", "__proto__")], ENTRIES), []);
});

Deno.test("searchItems: no notes search keeps names only, and says names when nothing matches", () => {
  const items = searchItems("zzzz", SNAPSHOT, [], NOTES_OFF);
  assertEquals(items.map((item) => item.kind === "none" && item.why), ["names"]);
});

Deno.test("searchItems: while the ask is young nothing is claimed, and a name that matches still lists", () => {
  assertEquals(searchItems("zzzz", SNAPSHOT, [], view("quiet")), []);
  const named = searchItems("week", SNAPSHOT, [], view("quiet"));
  assertEquals(named.map((item) => item.kind), ["heading", "hit"]);
});

Deno.test("searchItems: a slow ask draws skeleton rows under a Notes heading that cannot be chosen", () => {
  const items = searchItems("zzzz", SNAPSHOT, [], view("waiting"));
  assertEquals(items.map((item) => item.kind), [
    "heading",
    ...Array(WAITING_NOTE_ROWS).fill("wait"),
  ]);
  assert(items.every((item) => !isChoosable(item)));
});

Deno.test("searchItems: the notes found follow the names, each choosable, in the order the core ranked them", () => {
  const items = searchItems("week", SNAPSHOT, [], view("done", [hit("a", "one"), hit("b", "two")]));
  assertEquals(items.map((item) => item.kind), [
    "heading",
    "hit",
    "heading",
    "foundNote",
    "foundNote",
  ]);
  const notes = items.filter((item) => item.kind === "foundNote");
  assert(notes.every(isChoosable));
  assertEquals(notes.map((item) => item.kind === "foundNote" && item.note.text), ["one", "two"]);
});

Deno.test("searchItems: an answer with nothing says nothing matches names and notes; failure and reading say so calmly", () => {
  assertEquals(
    searchItems("zzzz", SNAPSHOT, [], view("done")).map((item) => item.kind === "none" && item.why),
    ["results"],
  );
  const failed = searchItems("zzzz", SNAPSHOT, [], view("failed"));
  assertEquals(failed.map((item) => item.kind), ["heading", "none"]);
  assertEquals(failed[1]?.kind === "none" && failed[1].why, "notesFailed");
  const reading = searchItems("zzzz", SNAPSHOT, [], view("done", [], 3));
  assertEquals(reading.map((item) => item.kind === "none" && item.why), [false, "notesReading"]);
});

Deno.test("searchItems: a note on a board that went while the answer was on its way is not listed", () => {
  const items = searchItems(
    "zzzz",
    SNAPSHOT,
    [],
    view("done", [hit("a", "gone", "", "01JB8Q0000000000000000GONE")]),
  );
  assertEquals(items.map((item) => item.kind === "none" && item.why), ["results"]);
});

/**
 * A clock the test moves: `fire(ms)` runs every task due by `ms` that is not canceled.
 */
function fakeClock() {
  const tasks: { run: () => void; ms: number; live: boolean }[] = [];
  const later: NotesLater = (run, ms) => {
    const task = { run, ms, live: true };
    tasks.push(task);
    return () => void (task.live = false);
  };
  return {
    later,
    fire: (ms: number) => {
      for (const task of tasks.filter((each) => each.live && each.ms <= ms)) {
        task.live = false;
        task.run();
      }
    },
  };
}

Deno.test("beginNotesAsk: the ask waits for the field to rest, then publishes done", async () => {
  const clock = fakeClock();
  const seen: NotesView[] = [];
  const asked: string[] = [];
  beginNotesAsk(
    (query) => {
      asked.push(query);
      return Promise.resolve({ hits: [hit("a", "x")], reading: 0 });
    },
    "invoice",
    (next) => seen.push(next),
    clock.later,
  );
  assertEquals(asked, []);
  clock.fire(NOTES_REST_MS);
  await Promise.resolve();
  assertEquals(asked, ["invoice"]);
  assertEquals(seen.map((next) => next.phase), ["done"]);
});

Deno.test("beginNotesAsk: a slow answer shows waiting first, and an answer after canceling is dropped", async () => {
  const clock = fakeClock();
  const seen: NotesView[] = [];
  let answer: (value: { hits: NoteHit[]; reading: number }) => void = () => {};
  const cancel = beginNotesAsk(
    () => new Promise((resolve) => (answer = resolve)),
    "invoice",
    (next) => seen.push(next),
    clock.later,
  );
  clock.fire(NOTES_REST_MS);
  clock.fire(10_000);
  assertEquals(seen.map((next) => next.phase), ["waiting"]);
  // The person typed on: the ask is canceled, and the old words' answer never reaches the panel.
  cancel();
  answer({ hits: [hit("a", "stale")], reading: 0 });
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(seen.map((next) => next.phase), ["waiting"]);
});

Deno.test("beginNotesAsk: canceled while resting, the core is never asked", () => {
  const clock = fakeClock();
  let asked = 0;
  const cancel = beginNotesAsk(
    () => {
      asked += 1;
      return Promise.resolve({ hits: [], reading: 0 });
    },
    "a",
    () => {},
    clock.later,
  );
  cancel();
  clock.fire(10_000);
  assertEquals(asked, 0);
});

Deno.test("beginNotesAsk: a refusal from the core is the failed state, never a throw", async () => {
  const clock = fakeClock();
  const core = fakeCore({ answer: () => Promise.reject(new Error("closed")) });
  const search = searchNotesThroughCore(new Bridge(core.bindings));
  const seen: NotesView[] = [];
  beginNotesAsk(search, "x", (next) => seen.push(next), clock.later);
  clock.fire(NOTES_REST_MS);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(seen.map((next) => next.phase), ["failed"]);
});
