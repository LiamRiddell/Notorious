/**
 * @module
 * Which lines of a note Solve truly calculates (#3938, `src/calculation.ts`): prose that Solve
 * Engine reads as a sum (a quoted sentence, a number in words it does not know) has no result,
 * and every real calculation keeps its own. The corpus is the one every note decision is tested
 * against (`tools/noteCorpus.ts`, through `#test-kit`). Boundary: the longest line, an empty note, a line that is one
 * word. Hostile: prototype words, look-alike characters, script-shaped text, a very long note.
 */
import { assert, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  CALCULATION_NOTES,
  PROSE_LINES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
} from "#test-kit";
import { evaluateNote, makeEngine, noteTotal, parseNote, shownLines } from "../engine.ts";
import { isCalculation, type LinePart, MAX_JUDGED_LINE, withoutProse } from "../src/calculation.ts";

const NOW = Date.UTC(2026, 11, 22, 12);

/**
 * The parts of a line from `text`, each named as `word:category`, read to `LinePart`s.
 */
function partsOf(text: string, ...named: string[]): LinePart[] {
  let at = 0;
  return named.map((entry) => {
    const [word = "", category = ""] = entry.split(":");
    const from = text.indexOf(word, at);
    at = from + word.length;
    return { from, to: at, category };
  });
}

Deno.test("calculation corpus: every line of prose has no result, wherever its digits and quotes are", () => {
  assert(PROSE_LINES.length >= 150, `${PROSE_LINES.length} lines of prose`);
  const engine = makeEngine();
  const wrong: string[] = [];
  for (const line of PROSE_LINES) {
    engine.clear();
    if (evaluateNote(engine, line).length > 0) wrong.push(line);
  }
  engine.clear();
  assertEquals(wrong, []);
});

Deno.test("calculation corpus: prose between real calculations is left out of results and the Total", () => {
  const engine = makeEngine();
  const note = ["2 km", ...PROSE_LINES.slice(0, 20), "300 m", "Q4 2026", "3 km"].join("\n");
  const lines = evaluateNote(engine, note);
  const { parsed, state } = parseNote(engine, note);
  const total = noteTotal(engine, parsed, state, NOW);
  engine.clear();
  assertEquals(lines.map((line) => line.text), ["2.00 km", "300.00 m", "3.00 km"]);
  assertEquals(total, "5.30 km");
});

Deno.test("calculation corpus: every real calculation keeps a result, none an error", () => {
  assert(CALCULATION_NOTES.length >= 80, `${CALCULATION_NOTES.length} calculation notes`);
  const engine = makeEngine();
  const wrong: string[] = [];
  for (const note of CALCULATION_NOTES) {
    engine.clear();
    const answered = new Set(evaluateNote(engine, note).map((line) => line.line));
    const lines = note.split("\n");
    const missing = lines.filter((text, index) =>
      text.trim() !== "" && !text.startsWith("#") && !answered.has(index)
    );
    if (missing.length > 0) wrong.push(`${note} lost ${missing.join(" | ")}`);
  }
  engine.clear();
  assertEquals(wrong, []);
});

Deno.test("calculation corpus: a calculation is never nulled by the lines around it", () => {
  const engine = makeEngine();
  const note = CALCULATION_NOTES.filter((one) => !one.includes("\n")).join("\n");
  const interleaved = note.split("\n").flatMap((line, index) => [PROSE_LINES[index] ?? "", line])
    .join("\n");
  const alone = evaluateNote(engine, note).length;
  const mixed = evaluateNote(engine, interleaved).length;
  engine.clear();
  assertEquals(mixed, alone, "the same lines calculate with prose between them");
});

Deno.test("calculation: one literal said back is no calculation, but a labeled number is", () => {
  assertEquals(isCalculation("800", partsOf("800", "800:number")), false);
  assertEquals(isCalculation('"hi"', partsOf('"hi"', '"hi":string')), false);
  assertEquals(isCalculation("rent: 800", partsOf("rent: 800", "800:number")), true);
  assertEquals(isCalculation("rent: 800", partsOf("rent: 800", "800:string")), false);
  assertEquals(
    isCalculation('"a" + "b"', partsOf('"a" + "b"', '"a":string', "+:operator", '"b":string')),
    true,
  );
  assertEquals(isCalculation("5 km", partsOf("5 km", "5:number", "km:unit")), true);
});

Deno.test("calculation: the parts must reach the whole line, past a list marker and a label", () => {
  assertEquals(isCalculation("", []), false, "no parts");
  // Text left over before, between or after the parts.
  assertEquals(
    isCalculation("Mac 00:1A 5E", partsOf("Mac 00:1A 5E", "5:number", "E:keyword")),
    false,
  );
  assertEquals(isCalculation("5 km stuff", partsOf("5 km stuff", "5:number", "km:unit")), false);
  assertEquals(isCalculation("5 ? km", partsOf("5 ? km", "5:number", "km:unit")), false);
  // A list marker, a label and a trailing comment are not left over.
  assertEquals(
    isCalculation("  2 + 3", partsOf("  2 + 3", "2:number", "+:operator", "3:number")),
    true,
  );
  assertEquals(
    isCalculation("- 2 + 3", partsOf("- 2 + 3", "2:number", "+:operator", "3:number")),
    true,
  );
  assertEquals(
    isCalculation("Total: 2 + 3", partsOf("Total: 2 + 3", "2:number", "+:operator", "3:number")),
    true,
  );
  assertEquals(isCalculation("2 km // walk", partsOf("2 km // walk", "2:number", "km:unit")), true);
  assertEquals(
    isCalculation("a: b: 2 + 3", partsOf("a: b: 2 + 3", "2:number", "+:operator", "3:number")),
    false,
  );
});

Deno.test("calculation: a very long line and a lone word are judged without the language service", () => {
  const engine = makeEngine();
  const long = `1+${"1".repeat(MAX_JUDGED_LINE)}`;
  assertEquals(evaluateNote(engine, long).length, 0, "past the longest line, prose");
  assertEquals(evaluateNote(engine, "x = 3\nx").map((line) => line.text), ["3", "3"]);
  assertEquals(evaluateNote(engine, "today").length, 1, "a word of Solve's own");
  engine.clear();
});

Deno.test("calculation: hostile text, prototype words and look-alikes never throw or claim a result", () => {
  const engine = makeEngine();
  for (
    const text of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "<script>alert(1)</script>", "\u202e5 + 5"]
  ) {
    engine.clear();
    assert(Array.isArray(evaluateNote(engine, text)), text.slice(0, 20));
  }
  // Cyrillic digits and a look-alike "x" are no sums.
  assertEquals(evaluateNote(engine, "\u0435\u0445\u0435 \u0455 5").length, 0);
  engine.clear();
});

Deno.test("calculation: withoutProse keeps lines with no result and never changes the lines it keeps", () => {
  const engine = makeEngine();
  const read = '2 + 3\nhello\n"quoted"';
  const parsed = engine.parseDocument(read).lines;
  const kept = withoutProse(engine, read, parsed);
  assertEquals(kept.length, parsed.length);
  assertEquals(kept.map((line) => line.result === null), [false, true, true]);
  assert(kept[0] === parsed[0], "a calculation is the engine's own line");
  assertEquals(shownLines(kept, { rates: null, allowed: false }, NOW).length, 1);
  engine.clear();
});

Deno.test("calculation: a keystroke's worth of judging stays fast on a long note", () => {
  const engine = makeEngine();
  const note = Array.from(
    { length: 2_000 },
    (_, line) => line % 2 === 0 ? `${line} * 3` : PROSE_LINES[line % PROSE_LINES.length] ?? "",
  ).join("\n");
  evaluateNote(engine, note);
  const started = performance.now();
  evaluateNote(engine, `${note}\n1 + 1`);
  assertFasterThan(performance.now() - started, 2_000, "a note of 2,000 lines, worked out again");
  engine.clear();
});
