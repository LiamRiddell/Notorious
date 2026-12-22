/**
 * @module
 * The words a note's editor offers as a word is typed (ADR-0161, `src/noteLanguage.ts`): where the
 * word before the caret starts, the names lines define, how the engine's categories and details
 * read, and the language as a whole on a note. Boundary: a caret at either end, past the end,
 * after no word. Hostile: prototype words as names, markup, look-alike characters, a line over
 * the limit, a note of thousands of lines.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_SUGGEST_LINE, MAX_SUGGESTIONS } from "@notorious/protocol";
import {
  caretOf,
  definedName,
  EngineCache,
  handleSolveMessage,
  kindOf,
  makeEngine,
  NoteLanguage,
  offered,
  readableDetail,
  type SolveReply,
  wordStart,
} from "../engine.ts";

/**
 * A short note: a name, a name with an underscore, a function, and the line being typed.
 */
const NOTE = "flights = 2 * 640 GBP\nhotel_cost = 300 GBP\ndouble(x) = x * 2\nfl";

/**
 * The labels offered at the end of `text` typed on line `line` of `note`.
 */
function labels(language: NoteLanguage, note: string, line: number, text: string): string[] {
  return language.suggest(note, line, text, text.length).words.map((word) => word.label);
}

Deno.test("suggest: the word before the caret starts after the last space or sign", () => {
  assertEquals(wordStart("fl", 2), 0);
  assertEquals(wordStart("5 kilo", 6), 2);
  assertEquals(wordStart("x = col", 7), 4);
  assertEquals(wordStart("hotel_cost", 5), 0, "an underscore is part of a name");
  assertEquals(wordStart("café", 4), 0, "a letter of any script is too");
  assertEquals(wordStart("(price", 6), 1);
  // Boundary: after no word, at the start, past the end, before the start.
  assertEquals(wordStart("2 * ", 4), 4);
  assertEquals(wordStart("abc", 0), 0);
  assertEquals(wordStart("abc", 99), 0);
  assertEquals(wordStart("abc", -5), 0);
  assertEquals(wordStart("", 0), 0);
});

Deno.test("suggest: a caret that is not a place on the line is read as the nearest one", () => {
  assertEquals(caretOf("abc", 1.7), 1);
  assertEquals(caretOf("abc", Number.NaN), 0);
  assertEquals(caretOf("abc", Number.POSITIVE_INFINITY), 3);
  assertEquals(caretOf("abc", Number.NEGATIVE_INFINITY), 0);
  assertEquals(caretOf("abc", -0), 0);
});

Deno.test("suggest: a line defines a name, an added or taken amount, or a function", () => {
  const engine = makeEngine();
  const named = (line: string) => definedName(engine.tokenizeForClassification(line));
  assertEquals(named("flights = 2 * 640 GBP"), "flights");
  assertEquals(named("  total += 5"), "total");
  assertEquals(named("total -= 5"), "total");
  assertEquals(named("double(x) = x * 2"), "double");
  assertEquals(named("area(w, h) = w * h"), "area");
  assertEquals(named("café = 2"), "café");
  // Solve reads a name of several words (`flight cost`), so `let x = 3` names `let x`.
  assertEquals(named("flight cost = 3 km"), "flight cost");
  assertEquals(named("let x = 3"), "let x");
  // Lines that define nothing: a comparison, a sum, prose, a heading, a label, a call.
  for (
    const line of ["x == 3", "x != 3", "x <= 3", "2 + 3", "# Trip", "", "Total: 4"]
  ) {
    assertEquals(named(line), null, line);
  }
  assertEquals(named("double(4)"), null, "a call defines nothing");
  assertEquals(named("kg = 2"), null, "a unit is not a name the note defines");
  // Boundary: no tokens, one token, tokens of no known shape.
  assertEquals(definedName([]), null);
  assertEquals(definedName([{ type: "IDENT", value: "x" }]), null);
  assertEquals(definedName([{ type: "IDENT", value: 7 }, { type: "EQUALS", value: "=" }]), null);
  assertEquals(definedName([{ type: "IDENT", value: "f" }, { type: "LPAREN", value: "(" }]), null);
});

Deno.test("suggest: the engine's categories and details read as the person reads them", () => {
  assertEquals(kindOf("variable"), "name");
  assertEquals(kindOf("function"), "function");
  assertEquals(kindOf("unit"), "unit");
  for (const category of ["keyword", "operator", "number", "datetime", "", "__proto__"]) {
    assertEquals(kindOf(category), "keyword", category);
  }
  assertEquals(readableDetail("dataRate"), "data rate");
  assertEquals(readableDetail("length"), "length");
  assertEquals(readableDetail(""), undefined);
  assertEquals(readableDetail(undefined), undefined);
  assertEquals(readableDetail("x".repeat(500))?.length, 64, "a long detail is cut to the limit");
});

Deno.test("suggest: names first, each once, never the word typed, only words it starts", () => {
  const words = offered([
    { label: "floor", category: "function" },
    { label: "fl", category: "unit", detail: "volume" },
    { label: "flights", category: "variable" },
    { label: "floor", category: "function" },
    { label: "kg", category: "unit" },
    { label: "", category: "unit" },
    { label: "f".repeat(65), category: "unit" },
    { label: "fL", category: "unit", detail: "volume" },
  ], "fl");
  assertEquals(words, [
    { label: "flights", kind: "name" },
    { label: "floor", kind: "function" },
    { label: "fL", kind: "unit", detail: "volume" },
  ]);
  const many = Array.from(
    { length: 500 },
    (_, index) => ({ label: `a${index}`, category: "unit" }),
  );
  assertEquals(offered(many, "a").length, MAX_SUGGESTIONS);
  assertEquals(offered([], "a"), []);
});

Deno.test("suggest: a note's names above the line, then Solve's own words", () => {
  const language = new NoteLanguage();
  assertEquals(labels(language, NOTE, 3, "fl").slice(0, 2), ["flights", "floor"]);
  assertEquals(labels(language, NOTE, 3, "ho")[0], "hotel_cost");
  assertEquals(labels(language, NOTE, 3, "dou")[0], "double");
  assert(!labels(language, NOTE, 1, "ho").includes("hotel_cost"), "named only below the line");
  assert(!labels(language, NOTE, 0, "fl").includes("flights"), "not on its own line");
  // The engine's British spelling of a function's group reads in American English.
  assertEquals(language.suggest(NOTE, 3, "fad", 3).words[0], {
    label: "fade",
    kind: "function",
    detail: "color",
  });
  const kilo = language.suggest(NOTE, 3, "5 kilo", 6);
  assertEquals(kilo.from, 2);
  assertEquals(kilo.words[0], { label: "kilobar", kind: "unit", detail: "pressure" });
  // A word typed mid line: only the part before the caret counts.
  assertEquals(language.suggest(NOTE, 3, "fl * 2", 2).words[0]?.label, "flights");
});

Deno.test("suggest: boundary: no word, an empty note, a caret past the end", () => {
  const language = new NoteLanguage();
  assertEquals(language.suggest(NOTE, 3, "2 * ", 4), { from: 4, words: [] });
  assertEquals(language.suggest(NOTE, 3, "", 0), { from: 0, words: [] });
  assert(labels(language, "", 0, "ho").includes("horsepower"), "the engine's words, no names");
  assertEquals(language.suggest(NOTE, 3, "fl", 99).words[0]?.label, "flights");
  assertEquals(language.suggest(NOTE, 99_999, "ho", 2).words[0]?.label, "hotel_cost");
  // A line over the limit is offered nothing.
  const long = "x".repeat(MAX_SUGGEST_LINE + 1);
  assertEquals(language.suggest(NOTE, 3, long, 5), { from: 0, words: [] });
});

Deno.test("suggest: hostile: prototype words as names are offered as words, and only that", async () => {
  await expectPrototypeUntouched(() => {
    const language = new NoteLanguage();
    const note = PROTOTYPE_WORDS.map((word) => `${word} = 1`).join("\n") + "\n";
    const offeredNames = labels(language, note, PROTOTYPE_WORDS.length, "con");
    assert(offeredNames.includes("constructor"));
    for (const word of PROTOTYPE_WORDS) {
      const words = language.suggest(note, 0, word, word.length).words;
      assert(Array.isArray(words), word);
    }
  });
});

Deno.test("suggest: hostile: markup, look-alike and broken text is read as text", () => {
  const language = new NoteLanguage();
  for (const edge of TEXT_EDGES) {
    const answer = language.suggest(edge, 1, edge.slice(0, 200), 200);
    assert(answer.words.every((word) => word.label.length <= 64), JSON.stringify(edge));
    assert(answer.from <= Math.min(200, edge.length));
  }
  // A Cyrillic "а" looks like "a" and is another letter, so it starts other words.
  assert(!labels(language, "", 0, "аcos").includes("acos"));
});

Deno.test("suggest: hostile: a note of 4,000 lines is read once, and each word answers fast", () => {
  const language = new NoteLanguage();
  const note = Array.from({ length: 4_000 }, (_, line) => `item${line} = ${line} GBP`).join("\n");
  language.suggest(note, 4_000, "item", 4);
  const started = performance.now();
  for (let typed = 0; typed < 20; typed++) language.suggest(note, 4_000, "item3", 5);
  const took = (performance.now() - started) / 20;
  assertEquals(language.suggest(note, 4_000, "item399", 7).words[0]?.label, "item3990");
  assertFasterThan(took, 16, `a word in a read note took ${took} ms`);
});

Deno.test("suggest: the worker reads names from the text it last worked the note out with", () => {
  const cache = new EngineCache();
  const replies: SolveReply[] = [];
  const post = (reply: SolveReply) => void replies.push(reply);
  const ask = (id: number, note: string) =>
    handleSolveMessage(
      cache,
      { type: "solve.suggest", id, note, line: 3, text: "fl", at: 2 },
      post,
    );
  // Before the note is worked out here it has no names, only Solve's words.
  assertEquals(ask(1, "n1"), true);
  handleSolveMessage(cache, { type: "solve.evaluate", id: 2, note: "n1", text: NOTE }, post);
  ask(3, "n1");
  ask(4, "other");
  const answers = replies.filter((reply) => reply.type === "solve.suggestions");
  assertEquals(answers.map((answer) => answer.id), [1, 3, 4]);
  const first = (index: number) =>
    answers[index]?.type === "solve.suggestions" ? answers[index].words[0]?.label : undefined;
  assertEquals([first(0), first(1), first(2)], ["floor", "flights", "floor"]);
  assertEquals(cache.textOf("n1"), NOTE);
  assertEquals(cache.textOf("never"), "");
});

Deno.test("suggest: a bad question is refused by the field at fault, with its id", () => {
  const cache = new EngineCache();
  const replies: SolveReply[] = [];
  const post = (reply: SolveReply) => void replies.push(reply);
  const base = { type: "solve.suggest", id: 9, note: "n1", line: 0, text: "fl", at: 2 };
  const cases: [Record<string, unknown>, string][] = [
    [{ ...base, note: "" }, "solve.suggest.note"],
    [{ ...base, line: -1 }, "solve.suggest.line"],
    [{ ...base, line: 1.5 }, "solve.suggest.line"],
    [{ ...base, at: MAX_SUGGEST_LINE + 1 }, "solve.suggest.at"],
    [{ ...base, text: "x".repeat(MAX_SUGGEST_LINE + 1) }, "solve.suggest.text"],
    [{ ...base, text: 7 }, "solve.suggest.text"],
    [{ ...base, extra: true }, 'unexpected field "extra"'],
  ];
  for (const [message, problem] of cases) {
    replies.length = 0;
    handleSolveMessage(cache, message, post);
    const reply = replies[0];
    assert(reply !== undefined && reply.type === "error", problem);
    assertEquals(reply.id, 9);
    assert(JSON.stringify(reply).includes(problem.replaceAll('"', '\\"')), problem);
  }
});

Deno.test("suggest: hostile: an inherited or smuggled question is never read", async () => {
  await expectPrototypeUntouched(() => {
    const cache = new EngineCache();
    const replies: SolveReply[] = [];
    const post = (reply: SolveReply) => void replies.push(reply);
    handleSolveMessage(cache, Object.create({ type: "solve.suggest", id: 1 }), post);
    handleSolveMessage(
      cache,
      JSON.parse(
        '{"type":"solve.suggest","id":2,"note":"n1","line":0,"text":"fl","at":2,"__proto__":{}}',
      ),
      post,
    );
    assert(replies.every((reply) => reply.type === "error"));
  });
});
