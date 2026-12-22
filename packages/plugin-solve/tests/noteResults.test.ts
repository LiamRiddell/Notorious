/**
 * @module
 * A note's results while it is edited (#490, ADR-0157): each answer Solve sends is paired with
 * the text it was worked out for, a line shows its result while it still reads as that text,
 * and the coloring hears of each new answer once. Boundary: no results, no lines, a result past
 * the last line, an empty line, Windows line breaks. Hostile: prototype words as lines, markup
 * and look-alike characters, a note of 100,000 lines paired inside a keystroke's budget.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  LiveResults,
  resultBeside,
  ResultWidget,
  shownResults,
  solveLines,
  solveNoteLines,
} from "../src/noteEditing.ts";

/**
 * One line's result, not an error.
 */
function answer(line: number, text: string) {
  return { line, text, error: false };
}

Deno.test("note results: the text worked out, line by line, and its results by line", () => {
  const lines = solveLines("2 * 3 =\nTotal", [answer(0, "6")]);
  assertEquals(lines.worked, ["2 * 3 =", "Total"]);
  assertEquals([...lines.results.entries()], [[0, answer(0, "6")]]);
  // Windows line breaks read as the editor reads them.
  assertEquals(solveLines("a\r\nb", []).worked, ["a", "b"]);
  // Boundary: nothing typed yet is one empty line with no results.
  assertEquals(solveLines("", []).worked, [""]);
  assertEquals(solveLines("", []).results.size, 0);
});

Deno.test("note results: a result shows beside its line only while the line is as worked out", () => {
  const lines = solveLines("x = 4\nx * 10", [answer(0, "4"), answer(1, "40")]);
  assertEquals(resultBeside(lines, 0, "x = 4"), answer(0, "4"));
  assertEquals(resultBeside(lines, 1, "x * 10"), answer(1, "40"));
  assertEquals(resultBeside(lines, 0, "x = 5"), undefined, "a changed line drops its result");
  assertEquals(resultBeside(lines, 1, "x * 1"), undefined, "a line being typed");
  // Boundary: a line Solve gave no result, a line past the text, a negative index.
  assertEquals(resultBeside(solveLines("Pack\n2 * 3", [answer(1, "6")]), 0, "Pack"), undefined);
  assertEquals(resultBeside(lines, 2, ""), undefined);
  assertEquals(resultBeside(lines, -1, "x = 4"), undefined);
  // A result for a line the text does not have is never drawn, even beside an empty line.
  const stray = solveLines("a", [answer(5, "9")]);
  assertEquals(resultBeside(stray, 5, ""), undefined);
});

Deno.test("note results: a new answer replaces the one before and tells the coloring once", () => {
  const live = new LiveResults("2 * 3", []);
  let heard = 0;
  const stop = live.subscribe(() => heard++);
  assertEquals(resultBeside(live.lines, 0, "2 * 3 ="), undefined, "opened with no answer");
  const first = [answer(0, "6")];
  live.update("2 * 3 =", first);
  assertEquals(heard, 1);
  assertEquals(resultBeside(live.lines, 0, "2 * 3 ="), answer(0, "6"));
  // The same results again, as when the editor draws for another reason, change nothing.
  live.update("2 * 3 = 6", first);
  assertEquals(heard, 1);
  assertEquals(live.lines.worked, ["2 * 3 ="]);
  // The next answer is paired with its own text.
  live.update("2 * 4 =", [answer(0, "8")]);
  assertEquals(heard, 2);
  assertEquals(resultBeside(live.lines, 0, "2 * 4 ="), answer(0, "8"));
  assertEquals(resultBeside(live.lines, 0, "2 * 3 ="), undefined, "the old line has no result");
  // An empty answer clears every result; a stopped listener hears nothing more.
  live.update("2 * 4 =", []);
  assertEquals(live.lines.results.size, 0);
  stop();
  live.update("1", [answer(0, "1")]);
  assertEquals(heard, 3);
});

Deno.test("note results: the opening answer is kept until a new one comes", () => {
  const opening = [answer(0, "£1,280.00")];
  const live = new LiveResults("flights = 2 * 640 GBP", opening);
  assertStrictEquals(live.lines.results.get(0), opening[0]);
  let heard = 0;
  live.subscribe(() => heard++);
  live.update("flights = 2 * 640 GBP", opening);
  assertEquals(heard, 0, "the answer the edit opened with is not news");
});

Deno.test("note results: an error answer shows beside its line as the card shows it", () => {
  const error = { line: 0, text: "No saved rate for GBP to XYZ", error: true };
  const lines = solveLines("5 GBP in XYZ", [error]);
  assertEquals(resultBeside(lines, 0, "5 GBP in XYZ"), error);
});

Deno.test("note results: hostile: prototype words as lines pair as text and touch nothing", async () => {
  await expectPrototypeUntouched(() => {
    const text = PROTOTYPE_WORDS.join("\n");
    const results = PROTOTYPE_WORDS.map((_, index) => answer(index, `${index}`));
    const lines = solveLines(text, results);
    PROTOTYPE_WORDS.forEach((word, index) => {
      assertEquals(resultBeside(lines, index, word), answer(index, `${index}`), word);
      assertEquals(resultBeside(lines, index, `${word} `), undefined, word);
    });
  });
});

Deno.test("note results: hostile: markup and look-alike characters are lines like any other", () => {
  for (const edge of TEXT_EDGES) {
    const single = edge.split(/\r?\n/)[0] ?? "";
    const lines = solveLines(edge, [answer(0, "1")]);
    assertEquals(resultBeside(lines, 0, single), answer(0, "1"), JSON.stringify(edge).slice(0, 40));
  }
  // A zero-width space or a right-to-left mark makes another line, which shows no result.
  const lines = solveLines("2 * 3 =", [answer(0, "6")]);
  assertEquals(resultBeside(lines, 0, "2 * 3 =​"), undefined);
  assertEquals(resultBeside(lines, 0, "‮2 * 3 ="), undefined);
  assertEquals(resultBeside(lines, 0, "<b>2 * 3 =</b>"), undefined);
});

Deno.test("note results: hostile: 100,000 lines are paired inside a keystroke's budget", () => {
  const text = Array.from({ length: 100_000 }, (_, line) => `${line} * 2`).join("\n");
  const results = Array.from({ length: 100_000 }, (_, line) => answer(line, `${line * 2}`));
  // Warmed once, as the editor is by the time a person types (#787): the first pairing also
  // pays for compiling it, and one timing can catch a collection the earlier tests left, so
  // the fastest of five is the pairing's own cost.
  new LiveResults("", []).update(text, results);
  let fastest = Number.POSITIVE_INFINITY;
  for (let round = 0; round < 5; round++) {
    const started = performance.now();
    const live = new LiveResults("", []);
    live.update(text, results);
    fastest = Math.min(fastest, performance.now() - started);
    assertEquals(resultBeside(live.lines, 99_999, "99999 * 2"), answer(99_999, "199998"));
  }
  assert(fastest < 50, `pairing took ${fastest} ms`);
});

/**
 * A result's element as the widget writes it: what the page's span has, kept in plain fields.
 */
class SpanStandIn {
  readonly classes = new Set(["nui-note__result"]);
  readonly attributes = new Map<string, string>();
  textContent: string | null = "";
  title = "";
  writes = 0;
  readonly classList = { contains: (name: string) => this.classes.has(name) };
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  setAttribute(name: string, value: string): void {
    this.writes++;
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.writes++;
    this.attributes.delete(name);
  }
}

Deno.test("note results: a changed result is put in the element it was in, not a new one (#1502)", () => {
  const span = new SpanStandIn();
  span.textContent = "£1,000.00";
  span.title = "£1,000.00";
  // The result changed: the widget says it can update the element it drew, and does.
  assert(new ResultWidget(answer(3, "£12,000.00")).updateDOM(span));
  assertEquals([span.textContent, span.title], ["£12,000.00", "£12,000.00"]);
  assertEquals(span.hasAttribute("data-error"), false);
  // An error is marked, and unmarked again by the next result.
  assert(new ResultWidget({ line: 3, text: "No rate", error: true }).updateDOM(span));
  assertEquals(span.hasAttribute("data-error"), true);
  assert(new ResultWidget(answer(3, "6")).updateDOM(span));
  assertEquals(span.hasAttribute("data-error"), false);
  // The same result again writes nothing to the element.
  const writes = span.writes;
  assert(new ResultWidget(answer(3, "6")).updateDOM(span));
  assertEquals(span.writes, writes);
});

Deno.test("note results: an element that is not a result is never written over", () => {
  const other = new SpanStandIn();
  other.classes.clear();
  other.classes.add("cm-widgetBuffer");
  other.textContent = "kept";
  assertEquals(new ResultWidget(answer(0, "6")).updateDOM(other), false);
  assertEquals(other.textContent, "kept");
  // Hostile text goes in as text, never as markup: the element is given no children.
  const span = new SpanStandIn();
  for (const text of TEXT_EDGES) {
    assert(new ResultWidget(answer(0, text)).updateDOM(span));
    assertEquals(span.textContent, text);
  }
  assertEquals(new ResultWidget(answer(0, "6")).eq(new ResultWidget(answer(1, "6"))), true);
  assertEquals(new ResultWidget(answer(0, "6")).eq(new ResultWidget(answer(0, "7"))), false);
});

Deno.test("note results: results only beside the lines they are for", () => {
  const results = [
    { line: 0, text: "1", error: false },
    { line: 1, text: "2", error: false },
    { line: 7, text: "9", error: false },
  ];
  const shown = shownResults(["a = 1", "b = 2"], ["a = 1", "b = 3"], results);
  assertEquals([...shown.keys()], [0], "a changed line drops its old result; a gone line too");
  assertEquals(shownResults([], [], results).size, 0);
});

Deno.test("note results: a line is settled while it reads as the text Solve worked out (#3938)", () => {
  const live = new LiveResults("x = 4\nHello 3 times", [answer(0, "4")]);
  const lines = solveNoteLines(live)(() => {});
  assertEquals(lines.settled?.(0, "x = 4"), true);
  assertEquals(lines.settled?.(1, "Hello 3 times"), true, "worked out, and no result");
  assertEquals(lines.settled?.(1, "Hello 3 times a"), false, "typed since");
  assertEquals(lines.settled?.(5, "past the last line"), false);
  // A new answer settles the line that was typed.
  live.update("x = 4\nHello 3 times a", [answer(0, "4")]);
  assertEquals(lines.settled?.(1, "Hello 3 times a"), true);
  lines.close?.();
});
