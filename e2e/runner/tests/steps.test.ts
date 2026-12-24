/**
 * How a step sentence is defined and found (#4159): what each placeholder takes, and that a
 * step no sentence matches, or two match, is refused with words that say which.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ScenarioError } from "../gherkin.ts";
import { MAX_STEP_CHARS, type StepArgument, StepTable, textAt } from "../steps.ts";

const nothing = (): Promise<void> => Promise.resolve();

/**
 * A table with `patterns` defined, each doing nothing.
 */
function tableOf(...patterns: string[]): StepTable<null> {
  const table = new StepTable<null>();
  for (const pattern of patterns) table.defineStep(pattern, nothing);
  return table;
}

/**
 * What the placeholders of `pattern` take from `text`, or the problem it is refused with.
 */
function taken(pattern: string, text: string): readonly StepArgument[] | string {
  try {
    return tableOf(pattern).findStep(text).args;
  } catch (error) {
    if (error instanceof ScenarioError) return error.problem;
    throw error;
  }
}

Deno.test("steps: each placeholder gives what it matched, a string without its quotes", () => {
  assertEquals(taken("{word} adds a sticky {string}", 'Sam adds a sticky "Ship it"'), [
    "Sam",
    "Ship it",
  ]);
  assertEquals(taken("the board has {int} stickies", "the board has 12 stickies"), [12]);
  assertEquals(taken("it is {int} below", "it is -3 below"), [-3]);
  assertEquals(taken("{int} notes", "10,000 notes"), [10_000]);
  assertEquals(taken("{int} notes", "1,234,567 notes"), [1_234_567]);
  assertEquals(taken("a sticky {string}", 'a sticky ""'), [""]);
  assertEquals(taken("the core restarts", "the core restarts"), []);
});

Deno.test("steps: the whole text must match, to the letter", () => {
  const undefinedStep = "scenario.step.undefined";
  assertEquals(taken("the core restarts", "the core restarts twice"), undefinedStep);
  assertEquals(taken("the core restarts", "then the core restarts"), undefinedStep);
  assertEquals(taken("the core restarts", "The core restarts"), undefinedStep);
  assertEquals(taken("the core restarts", "the core restarts "), undefinedStep);
  assertEquals(taken("{word} sees it", "Sam Lee sees it"), undefinedStep);
  assertEquals(taken("a sticky {string}", "a sticky Ship"), undefinedStep);
  assertEquals(taken("a sticky {string}", 'a sticky "a" and "b"'), undefinedStep);
  assertEquals(taken("{int} stickies", "1.5 stickies"), undefinedStep);
  assertEquals(taken("{int} stickies", "9999999999999999 stickies"), undefinedStep);
  for (const odd of ["1,00", "1000,000", ",100", "1,", "1,,000"]) {
    assertEquals(taken("{int} stickies", `${odd} stickies`), undefinedStep, odd);
  }
});

Deno.test("steps: characters of a regular expression in a sentence are themselves", () => {
  assertEquals(taken("the total is $5.00 (about)", "the total is $5.00 (about)"), []);
  assertEquals(
    taken("the total is $5.00 (about)", "the total is $5x00 (about)"),
    "scenario.step.undefined",
  );
  assertEquals(taken("a|b", "a"), "scenario.step.undefined");
  assertEquals(taken(".*", "anything"), "scenario.step.undefined");
  assertEquals(taken("[a-z]+ {float}", "[a-z]+ {float}"), []);
});

Deno.test("steps: an undefined step names the sentences that start with the same word", () => {
  const table = tableOf("Sam adds a sticky {string}", "Sam sees it", "the core restarts");
  const error = assertThrows(() => table.findStep("Sam removes it"), ScenarioError);
  assertEquals(error.problem, "scenario.step.undefined");
  assert(error.message.includes('No step is defined for "Sam removes it"'), error.message);
  assert(error.message.includes('"Sam adds a sticky {string}", "Sam sees it"'), error.message);
  assert(!error.message.includes("the core restarts"), error.message);
  const alone = assertThrows(() => table.findStep("nobody is here"), ScenarioError);
  assert(alone.message.includes("No step sentence starts with the same word"), alone.message);
});

Deno.test("steps: a text two sentences match is refused, naming both", () => {
  const table = tableOf("{word} adds a sticky {string}", "Sam adds a sticky {string}");
  const error = assertThrows(() => table.findStep('Sam adds a sticky "A"'), ScenarioError);
  assertEquals(error.problem, "scenario.step.ambiguous");
  assert(error.message.includes('"{word} adds a sticky {string}"'), error.message);
  assert(error.message.includes('"Sam adds a sticky {string}"'), error.message);
  assertEquals(table.findStep('Ada adds a sticky "A"').args, ["Ada", "A"]);
});

Deno.test("steps: a sentence defined twice, an empty one and a too long one are refused", () => {
  const table = tableOf("the core restarts");
  const twice = assertThrows(() => table.defineStep("the core restarts", nothing), ScenarioError);
  assertEquals(twice.problem, "scenario.step.duplicate");
  for (const pattern of ["", "   ", "a".repeat(MAX_STEP_CHARS + 1)]) {
    const error = assertThrows(() => table.defineStep(pattern, nothing), ScenarioError);
    assertEquals(error.problem, "scenario.invalid");
  }
});

Deno.test("steps: the found step runs what was defined for it", async () => {
  const table = new StepTable<string[]>();
  table.defineStep("{word} says {string}", (seen, args) => {
    seen.push(args.join(":"));
    return Promise.resolve();
  });
  const seen: string[] = [];
  const found = table.findStep('Sam says "hi"');
  await found.run(seen, found.args, { keyword: "When", text: 'Sam says "hi"', line: 1 });
  assertEquals(seen, ["Sam:hi"]);
});

Deno.test("steps: prototype words are text like any other", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(taken("{word} adds {string}", `${word} adds "${word}"`), [word, word]);
    assertEquals(taken(word, word), []);
    assertEquals(taken("the core restarts", word), "scenario.step.undefined");
  }
});

Deno.test("steps: a hostile text is answered quickly, and never echoed whole", () => {
  const table = tableOf(
    "{word} {word} {word} {word} done",
    "{string}{string}{string} done",
    "{int}{int}{int} done",
    "{word} adds a sticky {string}",
  );
  const texts = [
    "a ".repeat(500),
    '"'.repeat(MAX_STEP_CHARS),
    "1".repeat(MAX_STEP_CHARS),
    `${"a".repeat(MAX_STEP_CHARS - 6)} done!`,
    "x".repeat(5_000_000),
    '\u202e\u0000 adds a sticky "\n',
  ];
  for (const text of texts) {
    const start = performance.now();
    const error = assertThrows(() => table.findStep(text), ScenarioError);
    assert(performance.now() - start < 1000, `${text.slice(0, 20)} took too long`);
    assert(error.message.length < 2000, "the message carries the whole text");
  }
});

Deno.test("steps: textAt gives a text, and refuses a number or a place past the end", () => {
  assertEquals(textAt(["Sam", 3], 0), "Sam");
  for (const index of [1, 2, -1, Number.NaN]) {
    const error = assertThrows(() => textAt(["Sam", 3], index), ScenarioError);
    assertEquals(error.problem, "scenario.invalid");
  }
});
