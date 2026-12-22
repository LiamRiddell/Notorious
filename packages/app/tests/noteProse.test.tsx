/**
 * @module
 * Prose with digits, quotation marks and operators rests as text wherever a note is drawn
 * (#3938): the card, the picture the exports and Copy as image paint, the editor while it is
 * typed in and a collapsed note, against the corpus every note decision shares
 * (`tools/noteCorpus.ts`). A real calculation is drawn as one when Solve gives it a result.
 * Boundary: an empty note, a blank line, the most rows. Hostile: prototype words, script-shaped
 * text and look-alike characters.
 */
import { assert, assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NO_STYLE } from "@notorious/model/blocks";
import { CALCULATION_NOTES, PROSE_LINES, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NoteCard } from "../src/blocks/note/card.tsx";
import { lineLook } from "../src/blocks/note/noteDecorations.ts";
import { noteRows } from "../src/blocks/note/noteRows.ts";
import { paintedNote } from "../src/blocks/note/picture.ts";

/**
 * A note reading `text`, 320 by 400.
 */
function note(text: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 400,
    title: "Launch",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The words a picture of a note says.
 */
const WORDS = Object.freeze({ untitled: "Untitled note", total: "Total" });

/**
 * A result for every line of `text` that is not blank or a heading, as Solve gives a calculation.
 */
function answers(text: string): { line: number; text: string; error: boolean }[] {
  return text.split("\n").flatMap((line, index) =>
    line.trim() === "" || line.startsWith("#") ? [] : [{ line: index, text: "1", error: false }]
  );
}

Deno.test("note prose: every line of the corpus rests as text on the card, with and without Solve", () => {
  assert(PROSE_LINES.length >= 150);
  for (const line of PROSE_LINES) {
    for (const rows of [noteRows(line, []).rows, noteRows(`${line}\nx\n${line}`, []).rows]) {
      assert(rows.every((row) => row.kind !== "line"), `a calculation: ${line}`);
    }
  }
});

Deno.test("note prose: the launch note is drawn as text, with no code colors and no result", () => {
  const text = PROSE_LINES.slice(0, 7).join("\n");
  const html = renderToStaticMarkup(<NoteCard block={note(text)} results={[]} />);
  assert(!html.includes("nui-hl-"), "no code colors");
  assert(!html.includes('data-slot="highlight"'), "no code styled line");
  assert(!html.includes("swapped-result"), "no results column");
  assert(html.includes("AGPL-3.0"), "the words are there");
});

Deno.test("note prose: the picture of a note paints its prose as text rows", () => {
  const painted = paintedNote(note(PROSE_LINES.join("\n"), { h: 100_000 }), { results: [] }, WORDS);
  assertEquals(painted.solve, false, "a text note, with no calculator icon");
  assert(painted.rows.every((row) => row.kind !== "line"), "no expression row");
  assertEquals(painted.rows.length, PROSE_LINES.length);
});

Deno.test("note prose: a collapsed note of prose has no summary and no total", () => {
  const painted = paintedNote(
    note(PROSE_LINES.join("\n"), { collapsed: true }),
    { results: [] },
    WORDS,
  );
  assertEquals(painted.folded, undefined);
  const html = renderToStaticMarkup(
    <NoteCard block={note(PROSE_LINES.join("\n"), { collapsed: true })} results={[]} />,
  );
  assert(!html.includes("nui-hl-"));
});

Deno.test("note prose: every real calculation is a line with its result on the card and the picture", () => {
  assert(CALCULATION_NOTES.length >= 80);
  for (const text of CALCULATION_NOTES) {
    const results = answers(text);
    // The line labeled `Total:` is the Total strip's value, not a row.
    const expected = results.length -
      text.split("\n").filter((line) => /^\s*total\s*:/i.test(line)).length;
    const rows = noteRows(text, results).rows;
    assertEquals(rows.filter((row) => row.kind === "line").length, expected, text);
    const painted = paintedNote(note(text, { h: 2_000 }), { results }, WORDS);
    assertEquals(painted.rows.filter((row) => row.kind === "line").length, expected, text);
    assert(painted.solve, text);
  }
});

Deno.test("note prose: in the editor a line Solve worked out with no result is prose too", () => {
  for (const line of PROSE_LINES) {
    assert(lineLook(line, false, true) !== "expression" || /[+\-*/^=(]\s*$/.test(line), line);
  }
  for (const text of CALCULATION_NOTES) {
    for (
      const line of text.split("\n").filter((one) => one.trim() !== "" && !one.startsWith("#"))
    ) {
      assertEquals(lineLook(line, true), "expression", line);
    }
  }
});

Deno.test("note prose: boundary and hostile notes read without a crash", () => {
  assertEquals(noteRows("", []).rows, []);
  assertEquals(noteRows("\n\n", []).rows.map((row) => row.kind), ["text", "text", "text"]);
  for (const word of PROTOTYPE_WORDS) {
    assert(noteRows(word, []).rows.every((row) => row.kind !== "line"), word);
  }
  const hostile = ["<script>alert(1)</script>", "1 / 0 \u202e", "\u0661\u0662 + \u0663", '"" + ""'];
  for (const line of hostile) assert(noteRows(line, []).rows.every((row) => row.kind !== "line"));
  assert(noteRows("1 + 1\n".repeat(50_000), []).rows.length <= 400, "the most rows");
});
