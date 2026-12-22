/**
 * @module
 * A note read for a picture as its card draws it (#1227, `blocks/note/picture.ts`): the Packing
 * board's "To buy" note holds `£16.00` beside its expression, its parts in the kit's colors, its
 * Total, its icon and its words; a text note, a folded note and an empty title read as their
 * cards do; only the rows the card has room for are read; every other kind is left to the canvas.
 * Through `imageSourceOf`, a picture of a board with its results paints them, and one without
 * paints notes as before. Hostile: prototype words, markup and an oversized note.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { iconPath } from "@notorious/ui";
import { FALLBACK_THEME, type PaintedNoteRow, type SceneBlock } from "@notorious/canvas";
import {
  notePictures,
  noteWords,
  paintedNote,
  type SolvedNote,
} from "../src/blocks/note/picture.ts";
import { imageSourceOf } from "../src/boardClipboard.ts";

/**
 * The words a test reads a note with.
 */
const WORDS = Object.freeze({ untitled: "Untitled note", total: "Total" });

/**
 * A note reading `text`, with its defaults filled in.
 */
function note(text: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 400,
    title: "To buy",
    text,
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The "To buy" note of the sample Japan trip's Packing board, and its results.
 */
const TO_BUY = "# Shops\nadapters = 2 * 8 GBP\numbrella = 25 GBP\n\nAsk at the hotel";
const SOLVED: SolvedNote = Object.freeze({
  results: [
    { line: 1, text: "£16.00", error: false },
    { line: 2, text: "£25.00", error: false },
  ],
  total: "£41.00",
});

/**
 * The expression rows of a read note.
 */
function lines(rows: readonly PaintedNoteRow[]) {
  return rows.flatMap((row) => row.kind === "line" ? [row] : []);
}

Deno.test("note picture: a painted note holds its results beside its expressions", () => {
  const painted = paintedNote(note(TO_BUY), SOLVED, WORDS);
  const [adapters, umbrella] = lines(painted.rows);
  assertEquals(adapters?.result, "£16.00");
  assertEquals(umbrella?.result, "£25.00");
  assertEquals(adapters?.pieces.map((piece) => piece.text).join(""), "adapters = 2 * 8 GBP");
  assertEquals(painted.total, "£41.00");
  assertEquals(painted.totalLabel, "Total");
  assertEquals(painted.solve, true);
  // The heading and the prose keep their places; a blank line keeps its row and paints nothing.
  assertEquals(painted.rows.map((row) => row.kind), ["heading", "line", "line", "text", "text"]);
  assertEquals(painted.rows[0], { kind: "heading", text: "Shops", level: 1 });
  assertEquals(painted.rows[3], { kind: "text", text: "" });
});

Deno.test("note picture: an expression's pieces carry the kit's colors", () => {
  const [adapters] = lines(paintedNote(note(TO_BUY), SOLVED, WORDS).rows);
  const colors = new Map(adapters?.pieces.map((piece) => [piece.text, piece.color]));
  assertEquals(colors.get("adapters"), "variable");
  assertEquals(colors.get("GBP"), "unit");
  assertEquals(colors.get("="), "operator");
  assertEquals(colors.get("2"), "number");
});

Deno.test("note picture: the icons are the kit's, a Solve note's and a text note's", () => {
  assertEquals(paintedNote(note(TO_BUY), SOLVED, WORDS).icon, iconPath("calculator"));
  const prose = paintedNote(note("Pack light\nBring a book"), { results: [] }, WORDS);
  assertEquals(prose.icon, iconPath("notepad-text"));
  assertEquals(prose.solve, false);
  assertEquals(prose.total, undefined);
  assertEquals(prose.alert, iconPath("circle-alert"));
});

Deno.test("note picture: an error reads as the line's error, with no result", () => {
  const solved = { results: [{ line: 0, text: "Unknown unit XYZ", error: true }] };
  const [line] = lines(paintedNote(note("5 XYZ"), solved, WORDS).rows);
  assertEquals(line?.error, "Unknown unit XYZ");
  assertEquals(line?.result, undefined);
});

Deno.test("note picture: an empty title reads as the placeholder in the words given", () => {
  const painted = paintedNote(note(TO_BUY, { title: "" }), SOLVED, {
    untitled: "Note sans titre",
    total: "Total",
  });
  assertEquals(painted.title, "Note sans titre");
  assertEquals(painted.placeholder, true);
  assertEquals(paintedNote(note(TO_BUY), SOLVED, WORDS).placeholder, false);
});

Deno.test("note picture: with no words given, a picture says the catalog's", () => {
  const read = notePictures(() => SOLVED)(note(TO_BUY, { title: "" }));
  assertEquals(read?.title, "Untitled note");
  assertEquals(read?.totalLabel, "Total");
  assertEquals(noteWords(), { untitled: "Untitled note", total: "Total" });
});

Deno.test("note picture: a folded note reads as its header, with its Total or last result", () => {
  const folded = paintedNote(note(TO_BUY, { collapsed: true, title: "" }), SOLVED, WORDS);
  assertEquals(folded.rows, []);
  assertEquals(folded.folded, { text: "£41.00", total: true });
  // A folded note with no title is named from its first heading, as its header is.
  assertEquals(folded.title, "Shops");
  const noTotal = paintedNote(
    note(TO_BUY, { collapsed: true }),
    { results: SOLVED.results },
    WORDS,
  );
  assertEquals(noTotal.folded, { text: "£25.00", total: false });
  assertEquals(paintedNote(note(TO_BUY), SOLVED, WORDS).folded, undefined);
});

Deno.test("note picture: only the rows the card has room for are read", () => {
  const text = Array.from({ length: 400 }, (_, index) => `${index} + 1`).join("\n");
  const painted = paintedNote(note(text, { h: 240 }), { results: [] }, WORDS);
  assertEquals(painted.rows.length, 240 / 24);
  for (const h of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(paintedNote(note(text, { h }), { results: [] }, WORDS).rows, [], String(h));
  }
});

Deno.test("note picture: only notes are read; every other kind is left to the canvas", () => {
  const asked: string[] = [];
  const read = notePictures((id) => {
    asked.push(id);
    return SOLVED;
  }, WORDS);
  assertEquals(read(note(TO_BUY, { id: "s", kind: "sticky" })), null);
  assertEquals(asked, []);
  assertEquals(read(note(TO_BUY, { id: "n" }))?.total, "£41.00");
  assertEquals(asked, ["n"]);
});

Deno.test("note picture: hostile text reads as text and leaves the prototypes alone", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "${constructor}"]) {
      const painted = paintedNote(note(`${word} = 2\n# ${word}`, { title: word }), {
        results: [{ line: 0, text: word, error: false }],
        total: word,
      }, WORDS);
      assertEquals(painted.title, word);
      assertEquals(lines(painted.rows)[0]?.result, word);
      assertEquals(painted.total, word);
    }
  });
  // A note of a million characters reads only the rows that fit.
  const huge = paintedNote(note("1 + 1\n".repeat(200_000), { h: 120 }), { results: [] }, WORDS);
  assert(huge.rows.length <= 5);
});

Deno.test("note picture: a picture with the board's results paints its notes as their cards", () => {
  const drawn = [note(TO_BUY), note("hello", { id: "s1", kind: "sticky" })];
  const board = { drawn, connectors: [], paths: new Map(), theme: FALLBACK_THEME };
  const source = imageSourceOf(["n1", "s1"], { ...board, solved: () => SOLVED });
  const read = source.notes;
  assert(read !== undefined, "the picture reads its notes");
  assertEquals(lines(read(note(TO_BUY))?.rows ?? [])[0]?.result, "£16.00");
  assertEquals(read(note("hello", { id: "s1", kind: "sticky" })), null);
  // A picture without the board's results paints its notes as the canvas draws them.
  assertEquals(imageSourceOf(["n1"], board).notes, undefined);
});

Deno.test("note picture: a folded note's answer follows its results when a dependency changes", () => {
  const text = "rent = 1200 GBP\nfood = 300 GBP\nrent + food";
  const before = { results: [{ line: 2, text: "£1,500.00", error: false }] };
  const after = { results: [{ line: 2, text: "£1,650.00", error: false }] };
  const first = paintedNote(note(text, { collapsed: true }), before, WORDS);
  const second = paintedNote(note(text, { collapsed: true }), after, WORDS);
  assertEquals(first.folded, { text: "£1,500.00", total: false });
  assertEquals(second.folded, { text: "£1,650.00", total: false });
  // A Total, when the note has one, is shown before the last result and follows its amounts too.
  const totaled = paintedNote(
    note(text, { collapsed: true }),
    { ...after, total: "£9.00" },
    WORDS,
  );
  assertEquals(totaled.folded, { text: "£9.00", total: true });
  // A line that now fails is no answer; the last line that still answers is.
  const failing = {
    results: [{ line: 0, text: "£1,200.00", error: false }, {
      line: 2,
      text: "Unknown",
      error: true,
    }],
  };
  assertEquals(
    paintedNote(note(text, { collapsed: true }), failing, WORDS).folded,
    { text: "£1,200.00", total: false },
  );
  // Open, the same note says no folded answer at all.
  assertEquals(paintedNote(note(text), after, WORDS).folded, undefined);
});

Deno.test("note picture: a folded note whose first line is an expression is named by that line", () => {
  const folded = paintedNote(
    note("flights = 2 * 640 GBP\nhotel = 5 * 120 GBP", { collapsed: true, title: "" }),
    { results: [] },
    WORDS,
  );
  assertEquals([folded.title, folded.placeholder], ["flights = 2 * 640 GBP", false]);
  // With a title of its own, the note keeps it; with only a heading further down, the heading names it.
  const own = paintedNote(note("2 + 3", { collapsed: true, title: "My costs" }), SOLVED, WORDS);
  assertEquals(own.title, "My costs");
  const headed = paintedNote(
    note("2 + 3\n# Costs", { collapsed: true, title: "" }),
    SOLVED,
    WORDS,
  );
  assertEquals(headed.title, "Costs");
});

Deno.test("note picture: a task line paints its box open or checked, in its order", () => {
  const painted = paintedNote(
    note("- [ ] Book seats\n- [x] Pay\n  - [ ] Nested"),
    { results: [] },
    WORDS,
  );
  assertEquals(painted.rows.map((row) => row.kind), ["text", "text", "text"]);
  const words = painted.rows.map((row) => (row.kind === "text" ? row.text : ""));
  assertEquals(words, ["\u2610 Book seats", "\u2611 Pay", "\u2610 Nested"]);
});

Deno.test("note picture: hostile: a task of markup or prototype words is painted as text with its box", () => {
  // Words with double underscores are Markdown bold when read, so the picture paints them without
  // the underscores; every other word is painted as written.
  const plain = PROTOTYPE_WORDS.filter((word) => !word.includes("__"));
  const texts = ["<script>alert(1)</script>", ...plain];
  const task = (text: string, index: number) => `- [${index % 2 === 0 ? " " : "x"}] ${text}`;
  const painted = paintedNote(note(texts.map(task).join("\n")), { results: [] }, WORDS);
  const words = painted.rows.map((row) => (row.kind === "text" ? row.text : ""));
  const box = (index: number) => (index % 2 === 0 ? "\u2610" : "\u2611");
  assertEquals(words, texts.map((text, index) => `${box(index)} ${text}`));
  // The underscored words still paint a box and a row each, and nothing throws.
  const underscored = PROTOTYPE_WORDS.filter((word) => word.includes("__"));
  const rows = paintedNote(note(underscored.map(task).join("\n")), { results: [] }, WORDS).rows;
  assertEquals(rows.length, underscored.length);
});
