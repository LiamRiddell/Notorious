/**
 * @module
 * The category Solve gives each part of a note's lines, which the note's editor colors them by
 * (ADR-0162, `src/noteLanguage.ts` and the `solve.tokens` message): the engine's own categories,
 * a lone name colored only while the note defines it, prose and half typed sums left uncolored,
 * and the parts the page reads. Boundary: an empty line, the longest line, line numbers past the
 * language service's slots, the most parts. Hostile: prototype words, markup, look-alike
 * characters, a bad or smuggled question, a page asking about every line of a long note.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_LINE_TOKENS, MAX_SUGGEST_LINE, MAX_TOKEN_LINES } from "@notorious/protocol";
import {
  cacheSlot,
  EngineCache,
  handleSolveMessage,
  NoteLanguage,
  readableTokens,
  type SolveReply,
  TOKEN_CACHE_LINES,
} from "../engine.ts";

/**
 * The parts of one line of `note` named by their text and category, as `km:unit`.
 */
function parts(language: NoteLanguage, note: string, text: string, line = 0): string[] {
  const answer = language.tokens(note, [{ line, text }]);
  return (answer.lines[0]?.tokens ?? []).map((token) =>
    `${text.slice(token.from, token.to)}:${token.category}`
  );
}

Deno.test("tokens: each part of an expression has Solve Engine's own category", () => {
  const language = new NoteLanguage();
  assertEquals(parts(language, "", "3 km to miles"), [
    "3:number",
    "km:unit",
    "to:keyword",
    "miles:unit",
  ]);
  assertEquals(parts(language, "", "sqrt(16) in hex"), [
    "sqrt:function",
    "(:punctuation",
    "16:number",
    "):punctuation",
    "in:keyword",
    "hex:function",
  ]);
  assertEquals(parts(language, "", "1 < 2"), ["1:number", "<:comparison", "2:number"]);
  // A color written out has Solve's category for it, which the editor draws as a number.
  assert(/^colou?r$/.test(parts(language, "", "#ff0000")[0]?.split(":")[1] ?? ""));
  // A label is left out of the parts; the editor keeps the kit's color for it.
  assertEquals(parts(language, "", "Total: 5 kg"), ["5:number", "kg:unit"]);
});

Deno.test("tokens: a lone name is colored while the note defines it, prose and half sums never", () => {
  const language = new NoteLanguage();
  const note = "flights = 2 * 640 GBP\nflights";
  assertEquals(parts(language, note, "flights", 1), ["flights:variable"]);
  assertEquals(parts(language, "", "flights", 1), [], "the note does not define it");
  // A name defined below the line still names it: a lone name is colored anywhere in the note.
  assertEquals(parts(language, "flights\nflights = 2", "flights", 0), ["flights:variable"]);
  assertEquals(parts(language, note, "hello there friend"), [], "prose is never colored");
  // Words Solve reads as a sum are one, though: `and` is Solve's operator.
  assertEquals(parts(language, note, "hotel and flights")[1], "and:operator");
  assertEquals(parts(language, note, "2 +"), [], "a half typed sum keeps the editor's colors");
  assertEquals(parts(language, note, ""), []);
  assertEquals(parts(language, note, "   "), []);
});

Deno.test("tokens: each line asked about is answered with its own number, in the order asked", () => {
  const language = new NoteLanguage();
  const answer = language.tokens("", [{ line: 7, text: "2 km" }, { line: 3, text: "prose" }]);
  assertEquals(answer.lines.map((line) => line.line), [7, 3]);
  assertEquals(answer.lines[0]?.tokens, [
    { from: 0, to: 1, category: "number" },
    { from: 2, to: 4, category: "unit" },
  ]);
  assertEquals(answer.lines[1]?.tokens, []);
  assertEquals(language.tokens("", []), { lines: [] });
});

Deno.test("tokens: boundary: lines share the service's slots, and each is still its own", () => {
  assertEquals(cacheSlot(0), 1);
  assertEquals(cacheSlot(TOKEN_CACHE_LINES - 1), TOKEN_CACHE_LINES);
  assertEquals(cacheSlot(TOKEN_CACHE_LINES), 1, "folded onto the first slot");
  const language = new NoteLanguage();
  // Two lines in one slot, asked in turn: each is answered for its own text.
  for (let round = 0; round < 2; round++) {
    assertEquals(parts(language, "", "3 km", 0), ["3:number", "km:unit"]);
    assertEquals(parts(language, "", "sqrt(4)", TOKEN_CACHE_LINES), [
      "sqrt:function",
      "(:punctuation",
      "4:number",
      "):punctuation",
    ]);
  }
});

Deno.test("tokens: boundary: the longest line is read, a longer one left uncolored", () => {
  const language = new NoteLanguage();
  const longest = `1+${"1".repeat(MAX_SUGGEST_LINE - 2)}`;
  assertEquals(parts(language, "", longest).length, 3);
  assertEquals(parts(language, "", `${longest}1`), []);
});

Deno.test("tokens: the parts the page reads are in order, apart, inside the line and named plainly", () => {
  const spans = [
    { from: 0, to: 1, category: "number" },
    { from: 0, to: 2, category: "unit" },
    { from: 2, to: 2, category: "unit" },
    { from: 2, to: 4, category: "Unit" },
    { from: 2, to: 4, category: "unit" },
    { from: 5, to: 9, category: "number" },
    { from: 5, to: 6, category: "x".repeat(33) },
    { from: 5, to: 6, category: "data-rate" },
  ];
  assertEquals(readableTokens(spans, 8), [
    { from: 0, to: 1, category: "number" },
    { from: 2, to: 4, category: "unit" },
    { from: 5, to: 6, category: "data-rate" },
  ]);
  const many = Array.from({ length: MAX_LINE_TOKENS + 5 }, (_, index) => ({
    from: index,
    to: index + 1,
    category: "number",
  }));
  assertEquals(readableTokens(many, 5_000).length, MAX_LINE_TOKENS, "the most parts a line has");
  assertEquals(readableTokens([], 0), []);
});

Deno.test("tokens: hostile: prototype words as names and lines color as any word", async () => {
  await expectPrototypeUntouched(() => {
    const language = new NoteLanguage();
    const note = PROTOTYPE_WORDS.map((word) => `${word} = 1`).join("\n");
    for (const [line, word] of PROTOTYPE_WORDS.entries()) {
      const answer = language.tokens(note, [{ line, text: word }]);
      for (const token of answer.lines[0]?.tokens ?? []) {
        assert(token.to <= word.length && /^[a-z][a-z-]*$/.test(token.category), word);
      }
    }
    assertEquals(readableTokens([{ from: 0, to: 1, category: "__proto__" }], 1), []);
    assertEquals(readableTokens([{ from: 0, to: 1, category: "constructor" }], 1).length, 1);
  });
});

Deno.test("tokens: hostile: odd text is answered inside its line, as text", () => {
  const language = new NoteLanguage();
  const lines = [...TEXT_EDGES, "<script>alert(1)</script> + 1", "1​2 km", "‮3 km"]
    .map((text, line) => ({ line, text: text.slice(0, MAX_SUGGEST_LINE) }));
  const answer = language.tokens("", lines);
  for (const [index, { tokens }] of answer.lines.entries()) {
    const length = lines[index]?.text.length ?? 0;
    for (const token of tokens) assert(token.from < token.to && token.to <= length, `${index}`);
  }
});

Deno.test("tokens: hostile: a page asking about every line of a long note stays inside a frame each time", () => {
  const language = new NoteLanguage();
  const note = Array.from({ length: 4_000 }, (_, line) => `v${line} = ${line} km`).join("\n");
  const asked = Array.from({ length: MAX_TOKEN_LINES }, (_, line) => ({
    line: line * 20,
    text: `v${line} * 2 km to miles`,
  }));
  language.tokens(note, asked);
  // Asked again with one line changed, as after a keystroke: the rest are kept.
  const typed = asked.map((line, index) => index === 0 ? { ...line, text: "v0 * 3 km" } : line);
  const started = performance.now();
  const answer = language.tokens(note, typed);
  const took = performance.now() - started;
  assertEquals(answer.lines.length, MAX_TOKEN_LINES);
  assertFasterThan(took, 16, `asking again took ${took} ms`);
});

Deno.test("tokens: the worker answers a question with the names of the note it last worked out", () => {
  const cache = new EngineCache();
  const replies: SolveReply[] = [];
  const post = (reply: SolveReply) => void replies.push(reply);
  const ask = (id: number, note: string) =>
    handleSolveMessage(
      cache,
      { type: "solve.tokens", id, note, lines: [{ line: 1, text: "flights" }] },
      post,
    );
  assertEquals(ask(1, "n1"), true);
  handleSolveMessage(
    cache,
    { type: "solve.evaluate", id: 2, note: "n1", text: "flights = 2" },
    post,
  );
  ask(3, "n1");
  ask(4, "other");
  const answers = replies.flatMap((reply) => reply.type === "solve.tokens.read" ? [reply] : []);
  assertEquals(answers.map((answer) => answer.id), [1, 3, 4]);
  assertEquals(answers.map((answer) => answer.lines[0]?.tokens.length), [0, 1, 0]);
});

Deno.test("tokens: a bad question is refused by the field at fault, with its id", () => {
  const cache = new EngineCache();
  const replies: SolveReply[] = [];
  const post = (reply: SolveReply) => void replies.push(reply);
  // Each case breaks one field of a well formed question; the refusal names that field.
  const base = { type: "solve.tokens", id: 9, note: "n1", lines: [{ line: 0, text: "2" }] };
  const tooMany = Array.from({ length: MAX_TOKEN_LINES + 1 }, () => ({ line: 0, text: "" }));
  const cases: [Record<string, unknown>, string][] = [
    [{ ...base, note: "" }, "solve.tokens.note"],
    [{ ...base, lines: [{ line: -1, text: "" }] }, "solve.tokens.lines"],
    [
      { ...base, lines: [{ line: 0, text: "x".repeat(MAX_SUGGEST_LINE + 1) }] },
      "solve.tokens.lines",
    ],
    [{ ...base, lines: tooMany }, "solve.tokens.lines"],
    [{ ...base, lines: "2" }, "solve.tokens.lines"],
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

Deno.test("tokens: hostile: an inherited or smuggled question is never read", async () => {
  await expectPrototypeUntouched(() => {
    const cache = new EngineCache();
    const replies: SolveReply[] = [];
    const post = (reply: SolveReply) => void replies.push(reply);
    handleSolveMessage(cache, Object.create({ type: "solve.tokens", id: 1 }), post);
    handleSolveMessage(cache, {
      type: "solve.tokens",
      id: 2,
      note: "n1",
      lines: [JSON.parse('{"line":0,"text":"2","__proto__":{"polluted":true}}')],
    }, post);
    assertEquals(replies.map((reply) => reply.type), ["error"]);
  });
});
