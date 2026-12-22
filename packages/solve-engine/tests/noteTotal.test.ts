/**
 * @module
 * A note's Total, worked out by its Solve worker (ADR-0163, `src/noteTotal.ts`): the sum of a
 * note's amounts in the first line's unit, prose left out, and no Total when adding the lines
 * would not be honest (a `Total:` label, a line built on another, a line that is not an amount,
 * units that cannot be added). Boundary: zero, negatives, one line, a round of sums, the largest
 * and smallest doubles, CRLF and blank lines, the longest result text. Hostile: prototype words as
 * names, markup, look-alike names, a note of thousands of lines inside its budget, and the warm
 * engine left as it was.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  addAmounts,
  AMOUNTS_PER_SUM,
  buildsOnNames,
  EngineCache,
  handleSolveMessage,
  makeEngine,
  MAX_RESULT_TEXT,
  noteTotal,
  parseNote,
  RateBook,
  readsOtherLines,
  shownLines,
  shownText,
  type SolveReply,
  totalAmounts,
} from "../engine.ts";
import { type ExchangeRates, NO_RATES } from "../module.ts";
import { NOW, ratesFetched } from "./ratesFixture.ts";

/**
 * The Total of `text` on a new engine, with `rates` when given; undefined when it has none.
 */
function totalOf(text: string, rates: ExchangeRates | null = null): string | undefined {
  const engine = makeEngine();
  const book = new RateBook();
  book.set({ rates, allowed: rates !== null });
  try {
    const { parsed, state } = parseNote(engine, text, book);
    return noteTotal(engine, parsed, state, NOW) ?? undefined;
  } finally {
    // The engine's table of rates is the whole thread's: leave it empty for the next test.
    book.set(NO_RATES);
    book.prime();
    engine.clear();
  }
}

/**
 * The amounts of `text` a Total would add, written as Solve shows them; null when it adds none.
 */
function amountsOf(text: string): string[] | null {
  const engine = makeEngine();
  const { parsed, state } = parseNote(engine, text);
  return totalAmounts(parsed)?.map((amount) => shownText(amount, state, NOW)) ?? null;
}

Deno.test("total: a note's amounts add up in the first line's unit, prose left out", () => {
  assertEquals(totalOf("2 km\n300 m"), "2.30 km");
  assertEquals(totalOf("1 mm\n1 m"), "1,001.00 mm");
  assertEquals(totalOf("£5\n£2.50"), "£7.50");
  assertEquals(totalOf("flights = 2 * 640 GBP\nhotel = 300 GBP"), "£1,580.00");
  assertEquals(totalOf("2 km to miles\n3 km"), "3.11 miles");
  assertEquals(totalOf("2 km * 3\n5 km / 2"), "8.50 km");
  assertEquals(totalOf("# Trip\nhello there friend\n2 km\nsome prose\n3 km"), "5.00 km");
  assertEquals(totalOf("2 km // walk\n3 km // run"), "5.00 km");
  assertEquals(totalOf("flight cost = 3 km\nhotel = 2 km"), "5.00 km", "a name of two words");
  assertEquals(totalOf("sum of 1 km, 2 km\n3 km"), "6.00 km", "a sum of its own amounts");
});

Deno.test("total: no Total when adding the lines would not be honest", () => {
  const none: [string, string][] = [
    ["Total: 5 km\n2 km\n3 km", "the note says its own Total"],
    ["flights = 2 * 640 GBP\nhotel = 300 GBP\nflights + hotel", "a line built on others"],
    ["flights = 640 GBP\nflights", "a line repeating a name"],
    ["x = 2 km\nx += 1 km", "a line adding to a name"],
    ["flight cost = 3 km\nflight cost * 2", "a line using a name of two words"],
    ["flight cost = 3 km\nflight cost += 1 km", "a line adding to a name of two words"],
    // A line that reads other lines says the note's own sum or builds on its lines.
    ["10 km\n20 km\nsum", "a lone sum says the note's own Total (#447)"],
    ["10 km\n20 km\ntotal", "a lone total"],
    ["£5\n£2.50\nTotal", "a lone total, capitalized"],
    ["2 km\n3 km\ntotal above", "the total of the lines above"],
    ["2 km\n3 km\naverage above", "the average of the lines above"],
    ["2 km\nprev + 1 km", "a line built on the line above"],
    ["2 km\nline 1 * 2", "a line built on a line by its number"],
    ["2 km\n3 km\nans + 1 km", "a line built on the answer above"],
    ["2 km\n3 km\nx = ans", "a name set to the answer above"],
    // A line that is not an amount with a unit, or a note with too little to add.
    ["2\n3", "plain numbers"],
    ["2 km\n3 kg", "units that cannot be added"],
    ["10%\n20%", "percentages"],
    ["5 USD\n3 EUR", "currencies with no rates"],
    ["2 km == 2000 m\n3 km", "a check"],
    ["today\ntomorrow", "dates"],
    ["price(x) = x * 2\n3 km", "a function"],
    ["2 km\n1/0", "an error"],
    ["2 km", "one line"],
    ["hello there friend", "prose"],
    ["", "an empty note"],
  ];
  for (const [text, why] of none) assertEquals(totalOf(text), undefined, why);
});

Deno.test("total: currencies are converted with the worker's rates, and say how old they are", () => {
  assertEquals(totalOf("5 USD\n3 EUR", { ...ratesFetched(), fetchedAt: NOW }), "$8.30");
  assertEquals(
    totalOf("5 USD\n3 EUR", ratesFetched(10 * 86_400_000)),
    "$8.30 (rates from Oct 6)",
  );
});

Deno.test("total amounts: every answered line in order, none when the note says its Total", () => {
  assertEquals(amountsOf("2 km\nsome words\n300 m"), ["2.00 km", "300.00 m"]);
  assertEquals(amountsOf("some words\nmore words"), [], "prose adds nothing");
  assertEquals(amountsOf(""), []);
  assertEquals(amountsOf("2 km\n  total : 5 km"), null, "a label in any case and spacing");
  assertEquals(amountsOf("2 km\n3"), ["2.00 km"], "a plain number is the line said back (#3938)");
  assertEquals(amountsOf("2 km\n1/0"), null, "an error");
});

Deno.test("builds on names: a line using a name another line defines", () => {
  const engine = makeEngine();
  assertEquals(buildsOnNames(engine, ["a = 1 km", "b = a"]), true);
  assertEquals(buildsOnNames(engine, ["a = 1 km", "a"]), true);
  assertEquals(buildsOnNames(engine, ["a = 1 km", "a += 1 km"]), true);
  assertEquals(buildsOnNames(engine, ["a = 1 km", "a -= 1 km"]), true);
  assertEquals(buildsOnNames(engine, ["a = 1 km", "b = 2 km"]), false, "its own name is no use");
  assertEquals(buildsOnNames(engine, ["a = 1 km", "a = 2 km"]), false);
  assertEquals(buildsOnNames(engine, ["2 km", "3 km"]), false, "no names");
  assertEquals(buildsOnNames(engine, []), false);
  // A doubt leaves the note without a Total: a name in a comment counts as a use.
  assertEquals(buildsOnNames(engine, ["a = 1 km", "2 km // not a"]), true);
  // A name only looks like one: Cyrillic `а` is not Latin `a`.
  assertEquals(buildsOnNames(engine, ["a = 1 km", "а"]), false);
});

Deno.test("builds on names: a name of several words is used where its words stand in a row", () => {
  const engine = makeEngine();
  assertEquals(buildsOnNames(engine, ["flight cost = 1 km", "flight cost * 2"]), true);
  assertEquals(buildsOnNames(engine, ["flight cost = 1 km", "flight cost += 1 km"]), true);
  assertEquals(buildsOnNames(engine, ["flight cost = 1 km", "2 km // the flight cost"]), true);
  assertEquals(buildsOnNames(engine, ["flight cost = 1 km", "flight cost = 2 km"]), false);
  assertEquals(buildsOnNames(engine, ["flight cost = 1 km", "flight = 2 km"]), false);
  assertEquals(buildsOnNames(engine, ["flight cost = 1 km", "cost flight"]), false, "out of order");
  assertEquals(buildsOnNames(engine, ["flight cost = 1 km", "cost = 2 km"]), false);
  // Boundary: a name and a longer name that starts with it, each found by its own words.
  assertEquals(buildsOnNames(engine, ["a = 1 km", "a b = 2 km", "a b"]), true);
  // Hostile: thousands of lines defining one name again are no use of it, each read once.
  assertEquals(buildsOnNames(engine, Array.from({ length: 5_000 }, () => "x = 1 km")), false);
  assertEquals(buildsOnNames(engine, PROTOTYPE_WORDS.map((word) => `${word} = 1 km`)), false);
});

Deno.test("reads other lines: Solve's words for the lines above, a line by number and prev", () => {
  const engine = makeEngine();
  const reading = [
    "sum",
    "total",
    "Total",
    "SUM",
    "total above",
    "sum above + 1 km",
    "average above",
    "max above",
    "prev",
    "prev + 1 km",
    "line 1",
    "line1 * 2",
    "sum(line 1, line 2)",
    "ans",
    "ans + 1 km",
    "2ans",
  ];
  for (const line of reading) assertEquals(readsOtherLines(engine, line), true, line);
  const notReading = [
    "2 km",
    "sum of 1 km, 2 km",
    "summary of the plan",
    "total: 5 km",
    "flights + hotel",
    "",
    "<script>sum</script>",
    // Cyrillic `ѕ` is not Latin `s`.
    "ѕum",
    // Words that hold `ans` and the capitalized `ANS`, which Solve does not read as the answer.
    "plans",
    "answer",
    "ANS",
    "Ans",
  ];
  for (const line of notReading) assertEquals(readsOtherLines(engine, line), false, line);
  // Hostile: a long line of the words is read once, and prototype words read as words.
  assertEquals(readsOtherLines(engine, "prev + ".repeat(5_000) + "1"), true);
  for (const word of PROTOTYPE_WORDS) assertEquals(readsOtherLines(engine, word), false, word);
});

Deno.test("add amounts: in rounds, in the first amount's unit, or not at all", () => {
  const engine = makeEngine();
  const amounts = (...texts: string[]) => texts.map((text) => engine.evaluateExpression(text));
  const shown = (text: string[]) => {
    const sum = addAmounts(engine, amounts(...text));
    return sum === null ? null : shownText(sum, NO_RATES, NOW);
  };
  assertEquals(shown([]), null);
  assertEquals(shown(["2 km"]), "2.00 km");
  assertEquals(shown(["2 km", "300 m"]), "2.30 km");
  assertEquals(shown(["2 km", "3 kg"]), null);
  assertEquals(shown(["1e400 m", "1 m"]), null, "an amount too large to write");
  // Boundary: one round exactly, one amount past it, and three rounds.
  for (const count of [AMOUNTS_PER_SUM, AMOUNTS_PER_SUM + 1, AMOUNTS_PER_SUM * 2 + 20]) {
    assertEquals(shown(Array.from({ length: count }, () => "1 km")), `${count}.00 km`);
  }
});

Deno.test("total: boundary: zero, negatives, blank lines, CRLF and the extreme doubles", () => {
  assertEquals(totalOf("1 km\n-1 km"), "0.00 km");
  assertEquals(totalOf("-0 km\n0 km"), "0.00 km");
  assertEquals(totalOf("-2 km\n-3 km"), "-5.00 km");
  assertEquals(totalOf("2 km\n\n\n3 km"), "5.00 km");
  assertEquals(totalOf("2 km\r\n300 m\r\n"), "2.30 km");
  assertEquals(totalOf("  \n2 km\n3 km\n"), "5.00 km");
  assertEquals(totalOf("1e-320 m\n1e-320 m"), "2e-320 m");
  assertEquals(totalOf("1e308 m\n1e308 m"), undefined, "a sum past the largest double");
  assertEquals(
    totalOf(Array.from({ length: 120 }, () => "1 km").join("\n")),
    "120.00 km",
  );
});

Deno.test("shown text: a result as the card shows it, cut to its longest and well formed", () => {
  const engine = makeEngine();
  assertEquals(shownText(engine.evaluateExpression("2 km"), NO_RATES, NOW), "2.00 km");
  const long = shownText(engine.evaluateExpression(`"${"a".repeat(300)}"`), NO_RATES, NOW);
  assertEquals(long.length, MAX_RESULT_TEXT);
  // Cut through a character written with two code units, the half left is replaced.
  const split = shownText(
    engine.evaluateExpression(`"${"a".repeat(199)}\u{1F600}"`),
    NO_RATES,
    NOW,
  );
  assert(split.isWellFormed() && split.length === MAX_RESULT_TEXT);
});

Deno.test("total: hostile: prototype words as names add like any name", async () => {
  await expectPrototypeUntouched(() => {
    const text = PROTOTYPE_WORDS.map((word, index) => `${word} = ${index + 1} km`).join("\n");
    const count = PROTOTYPE_WORDS.length;
    assertEquals(totalOf(text), `${(count * (count + 1)) / 2}.00 km`);
    assertEquals(totalOf("constructor = 2 km\ntoString = 3 km"), "5.00 km");
    assertEquals(totalOf("constructor = 2 km\nconstructor"), undefined);
  });
});

Deno.test("total: hostile: markup and odd text are read as text", () => {
  assertEquals(totalOf("<b>2 km</b>\n3 km"), undefined);
  assertEquals(totalOf("<script>alert(1)</script>\n2 km\n3 km"), "5.00 km");
  for (const edge of TEXT_EDGES) {
    const total = totalOf(`${edge}\n2 km\n3 km`);
    assert(total === undefined || total === "5.00 km", JSON.stringify(edge));
  }
});

Deno.test("total: hostile: a note of thousands of amounts adds inside its budget", () => {
  const engine = makeEngine();
  const text = Array.from(
    { length: 5_000 },
    (_, line) => line % 3 === 0 ? `note line ${line}` : `${(line % 9) + 1} km`,
  ).join("\n");
  const { parsed, state } = parseNote(engine, text);
  // Warmed once, as a note is by the time its Total shows: the first run also pays for compiling,
  // and one timing can catch a collection or another job on a busy machine, so the fastest of
  // five is the Total's own cost.
  assertEquals(noteTotal(engine, parsed, state, NOW), "18,325.00 km");
  let fastest = Number.POSITIVE_INFINITY;
  for (let round = 0; round < 5; round++) {
    const started = performance.now();
    const total = noteTotal(engine, parsed, state, NOW);
    fastest = Math.min(fastest, performance.now() - started);
    assertEquals(total, "18,325.00 km");
  }
  assert(fastest < 60, `the Total took ${fastest} ms`);
});

Deno.test("total: the warm engine works the note out the same after its Total", () => {
  const engine = makeEngine();
  const text = "flights = 640 GBP\nhotel = 300 GBP\n2 km\nflights * 2";
  const first = parseNote(engine, text);
  const before = shownLines(first.parsed, first.state, NOW);
  noteTotal(engine, first.parsed, first.state, NOW);
  addAmounts(engine, [engine.evaluateExpression("1 km"), engine.evaluateExpression("2 km")]);
  const again = parseNote(engine, text);
  assertEquals(shownLines(again.parsed, again.state, NOW), before);
});

Deno.test("total: the worker's result carries the Total only when the note has one", () => {
  const cache = new EngineCache();
  const replies: SolveReply[] = [];
  const post = (reply: SolveReply) => void replies.push(reply);
  handleSolveMessage(
    cache,
    { type: "solve.evaluate", id: 1, note: "n1", text: "2 km\n300 m" },
    post,
  );
  handleSolveMessage(cache, { type: "solve.evaluate", id: 2, note: "n1", text: "2\n3" }, post);
  const [summed, plain] = replies;
  assert(summed?.type === "solve.result" && plain?.type === "solve.result");
  assertEquals(summed.total, "2.30 km");
  assertEquals(summed.lines.map((line) => line.text), ["2.00 km", "300.00 m"]);
  assertEquals(Object.hasOwn(plain, "total"), false);
  assertEquals(cache.work("n2", "2 km\n3 km", NOW), {
    lines: [
      { line: 0, text: "2.00 km", error: false },
      { line: 1, text: "3.00 km", error: false },
    ],
    total: "5.00 km",
  });
});
