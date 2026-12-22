/**
 * @module
 * Tests for the Solve half of the keystroke probe (../scripts/solveProbe.ts, #1502): its note has
 * 400 lines the board takes and the real Solve Engine works out, digits typed into its first line
 * keep it a sum, the readings of the stand-in's counts are read through a check, and a reading
 * counts only when an answer came back and no work-out failed.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { Board } from "@notorious/model";
import { evaluateNote, makeEngine, MAX_NOTE_TEXT } from "@notorious/solve-engine/engine";
import { createRegistry } from "@notorious/commands";
import {
  answered,
  noteAddScript,
  noteFirstLineScript,
  noteSelectScript,
  PROBE_CARET_COLUMN,
  PROBE_DIGITS,
  PROBE_NOTE,
  PROBE_NOTE_FIRST_LINE,
  PROBE_NOTE_LINES,
  probeNoteInput,
  probeNoteText,
  readCounts,
  SOLVE_ANSWERED,
  SOLVE_COUNTS,
  solveDuring,
  typedIntoFirstLine,
} from "../scripts/solveProbe.ts";
import { KEYSTROKES } from "../scripts/keystrokeProbe.ts";

Deno.test("solve probe: its note has 400 lines under the engine's limit and starts with a name", () => {
  const text = probeNoteText();
  assertEquals(text.split("\n").length, PROBE_NOTE_LINES);
  assertEquals(PROBE_NOTE_LINES, 400);
  assert(text.length < MAX_NOTE_TEXT, `${text.length} characters`);
  assertEquals(text.split("\n")[0], PROBE_NOTE_FIRST_LINE);
  // The caret goes after "budget = ", where a digit stays part of the number.
  assertEquals(PROBE_NOTE_FIRST_LINE.slice(0, PROBE_CARET_COLUMN), "budget = ");
});

Deno.test("solve probe: a count that is no whole number of lines gives the whole lines it holds", () => {
  assertEquals(probeNoteText(3).split("\n").length, 3);
  assertEquals(probeNoteText(3.9).split("\n").length, 3);
  for (const count of [-5, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
    assertEquals(probeNoteText(count), "", String(count));
  }
  assertEquals(probeNoteText(0), "");
});

Deno.test("solve probe: the engine gives real work, a result for most lines and a changed answer for a digit", () => {
  const engine = makeEngine();
  const results = evaluateNote(engine, probeNoteText());
  // Three lines of four are sums or definitions; the prose line of each group has none.
  assert(results.length > PROBE_NOTE_LINES / 2, `${results.length} results`);
  assert(results.every((result) => !result.error), "no line of the note is an error");
  // A digit typed into the name's line changes the answer of every line that uses it.
  const typed = probeNoteText().replace("budget = 1 GBP", `budget = ${PROBE_DIGITS}1 GBP`);
  const changed = evaluateNote(engine, typed);
  const before = new Map(results.map((result) => [result.line, result.text]));
  const differing = changed.filter((result) => before.get(result.line) !== result.text).length;
  assert(differing > PROBE_NOTE_LINES / 8, `${differing} lines changed`);
});

Deno.test("solve probe: every digit the probe types leaves its first line a sum Solve works out", () => {
  let line = PROBE_NOTE_FIRST_LINE;
  const engine = makeEngine();
  for (let key = 0; key < KEYSTROKES; key++) {
    const digit = PROBE_DIGITS[key % PROBE_DIGITS.length] ?? "";
    line = line.slice(0, PROBE_CARET_COLUMN + key) + digit + line.slice(PROBE_CARET_COLUMN + key);
    assert(typedIntoFirstLine(line), line);
    const [first] = evaluateNote(engine, line);
    assert(first !== undefined && !first.error, line);
  }
});

Deno.test("solve probe: the board takes the note as an agent's addition", () => {
  const input = probeNoteInput(2_400);
  assertEquals([input.block.id, input.block.kind, input.block.x], [PROBE_NOTE, "note", 2_400]);
  assertEquals(input.block.text, probeNoteText());
  const command = createRegistry().edit("board.block.add");
  assert(command !== undefined);
  const edits = command.plan(command.input.read(input, "input"), Board.create(), { board: null });
  assert(edits.length > 0);
  // A place that is not finite puts the note at the board's left edge.
  for (const place of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))) {
    assertEquals(probeNoteInput(place).block.x, 0, String(place));
  }
});

Deno.test("solve probe: the page scripts carry the note's data as data", () => {
  assert(noteAddScript().includes(JSON.stringify(PROBE_NOTE)));
  assert(noteAddScript().includes('"board.block.add"'));
  assert(noteSelectScript().includes(JSON.stringify(PROBE_NOTE)));
  assert(noteFirstLineScript().includes(JSON.stringify(PROBE_NOTE)));
  assert(SOLVE_ANSWERED.includes("answers"));
  // The counts are read once the stand-in's work is settled, never before.
  assert(SOLVE_COUNTS.indexOf("solvedSettled") < SOLVE_COUNTS.indexOf("solved()"));
});

Deno.test("solve probe: counts are read as four whole numbers, never as anything else", () => {
  const counts = { sent: 30, answers: 12, overtaken: 17, failures: 0 };
  assertEquals(readCounts(counts), counts);
  assertEquals(readCounts({ ...counts, extra: "ignored" }), counts);
  for (const value of VALUE_EDGES.filter((each) => typeof each !== "object" || each === null)) {
    assertEquals(readCounts(value), undefined, typeof value);
  }
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "3", null, undefined]) {
    assertEquals(readCounts({ ...counts, answers: bad }), undefined, String(bad));
    assertEquals(readCounts({ ...counts, failures: bad }), undefined, String(bad));
  }
  assertEquals(readCounts({ sent: 1 }), undefined);
  // A prototype name is not a count the object holds.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(readCounts({ [word]: 5 }), undefined, word);
  }
});

Deno.test("solve probe: a reading counts only when an answer came back and nothing failed", () => {
  const before = { sent: 10, answers: 4, overtaken: 2, failures: 0 };
  const after = { sent: 40, answers: 21, overtaken: 17, failures: 0 };
  const during = solveDuring(before, after);
  assertEquals(during, { sent: 30, answers: 17, overtaken: 15, failures: 0 });
  assert(answered(during));
  // No answer during the run: the keys never reached Solve, or its answers never came back.
  assert(!answered(solveDuring(before, { ...before, sent: 40 })));
  // A failed work-out is not an answer to rely on.
  assert(!answered({ sent: 30, answers: 17, overtaken: 0, failures: 1 }));
  // A missing reading, or one that went down (a page that started again), never counts.
  assert(!answered(undefined));
  assertEquals(solveDuring(undefined, after), undefined);
  assertEquals(solveDuring(before, undefined), undefined);
  assertEquals(solveDuring(after, before), undefined);
});

Deno.test("solve probe: the first line counts as typed into only when it holds more digits than it began with", () => {
  assert(typedIntoFirstLine("budget = 12 GBP"));
  assert(typedIntoFirstLine("budget = 1234567890123456789012345678901 GBP"));
  assert(!typedIntoFirstLine(PROBE_NOTE_FIRST_LINE));
  for (const line of ["budget = GBP", "budgets = 12 GBP", "budget = 1a2 GBP", "", "budget = 12"]) {
    assert(!typedIntoFirstLine(line), line);
  }
  for (const value of VALUE_EDGES.filter((each) => typeof each !== "string")) {
    assert(!typedIntoFirstLine(value), typeof value);
  }
});
