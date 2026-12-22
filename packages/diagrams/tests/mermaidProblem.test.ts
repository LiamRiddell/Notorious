/**
 * @module
 * Reading Mermaid's refusals (#1263, ADR-0334): the older grammars' parse error names its line in
 * `hash.loc.first_line` or `hash.line` (from 0), the newer ones in the message; an unknown diagram
 * type is said in plain words; anything else thrown (a string, a number, null, a hostile object
 * with a getter that throws or a prototype field) is read for its message alone and never throws.
 */
import { assertEquals } from "@std/assert";
import { mermaidProblem } from "../mermaid.ts";
import { diagramProblem, MAX_PROBLEM_MESSAGE } from "../module.ts";

Deno.test("mermaid problem: a parse error's line from its hash, its first sentence as words", () => {
  const error = Object.assign(
    new Error("Parse error on line 3:\n a -->\n-----^\nExpecting 'NODE'"),
    {
      hash: { text: "-->", loc: { first_line: 3, last_line: 3 } },
    },
  );
  assertEquals(mermaidProblem(error), {
    message: "Parse error: Expecting 'NODE'",
    line: 3,
    column: null,
  });
  // `hash.line` counts from 0.
  const counted = Object.assign(new Error("Lexical error"), { hash: { line: 4 } });
  assertEquals(mermaidProblem(counted), { message: "Lexical error", line: 5, column: null });
});

Deno.test("mermaid problem: a newer grammar's line from its message", () => {
  const error = new Error("Parsing failed: Expecting token of type 'EOF' at line 2, column 5");
  assertEquals(mermaidProblem(error).line, 2);
  assertEquals(mermaidProblem("Error: Lexer error on line 7").line, 7);
});

Deno.test("mermaid problem: an unknown first word is said in plain words", () => {
  const problem = mermaidProblem(
    new Error("No diagram type detected matching given configuration for text: flowchrt LR"),
  );
  assertEquals(
    problem.message,
    "The first line does not name a diagram Mermaid draws, such as flowchart or sequenceDiagram",
  );
  assertEquals(problem.line, null);
});

Deno.test("hostile: whatever is thrown is read without trusting its shape", () => {
  const getter = {
    get message(): string {
      throw new Error("no");
    },
  };
  const hostile = [null, undefined, 7, Symbol("x"), {}, [], getter, { message: 5 }, {
    hash: { loc: { first_line: -3 }, line: 1.5 },
    message: "x",
  }, JSON.parse('{"__proto__": {"message": "polluted"}}')];
  for (const value of hostile) {
    const problem = mermaidProblem(value);
    assertEquals(typeof problem.message, "string");
    assertEquals(problem.line === null || problem.line >= 1, true);
  }
  assertEquals(mermaidProblem({ hash: { loc: { first_line: -3 }, line: 1.5 }, message: "x" }), {
    message: "x",
    line: null,
    column: null,
  });
});

Deno.test("diagram problem: cut to its limit at a whole character, blank runs made single", () => {
  const long = diagramProblem(`${"\u{1F600}".repeat(MAX_PROBLEM_MESSAGE + 10)}`);
  assertEquals([...long.message].length, MAX_PROBLEM_MESSAGE);
  assertEquals(long.message.isWellFormed(), true);
  assertEquals(diagramProblem("a\n\n  b\tc").message, "a b c");
  assertEquals(diagramProblem("   ").message, "The diagram could not be drawn");
  assertEquals(diagramProblem("x", 0).line, null);
  assertEquals(diagramProblem("x", Number.NaN).line, null);
  assertEquals(diagramProblem("x", 12).line, 12);
  assertEquals(diagramProblem("x", 12, 4).column, 4);
  // A column is kept only with a line, and only from 1.
  assertEquals(diagramProblem("x", null, 4).column, null);
  assertEquals(diagramProblem("x", 2, 0).column, null);
  assertEquals(diagramProblem("x", 2, 1.5).column, null);
});

Deno.test("mermaid problem: an older grammar's column from its hash, counted from 0", () => {
  const error = Object.assign(new Error("Parse error on line 2:\n...\nExpecting 'SEMI'"), {
    hash: { loc: { first_line: 2, first_column: 6 } },
  });
  assertEquals(mermaidProblem(error), {
    message: "Parse error: Expecting 'SEMI'",
    line: 2,
    column: 7,
  });
});

Deno.test("mermaid problem: a newer grammar's place from its result, its words without it", () => {
  const lexer = Object.assign(
    new Error("Parsing failed: Lexer error on line 2, column 5: unexpected character: ->x<-"),
    { result: { lexerErrors: [{ line: 2, column: 5 }], parserErrors: [] } },
  );
  assertEquals(mermaidProblem(lexer), {
    message: "Parsing failed: Lexer error: unexpected character: ->x<-",
    line: 2,
    column: 5,
  });
  const parser = Object.assign(new Error("Parsing failed: Parse error on line 3, column 1: no"), {
    result: { lexerErrors: [], parserErrors: [{ token: { startLine: 3, startColumn: 1 } }] },
  });
  assertEquals([mermaidProblem(parser).line, mermaidProblem(parser).column], [3, 1]);
  // Only the message: its line and column.
  assertEquals(mermaidProblem("Parse error on line 4, column 9: x").column, 9);
});

Deno.test("mermaid problem: a place read back past front matter, directives and comments", () => {
  const source = [
    "---",
    "title: Steps",
    "---",
    "%%{init: {'theme': 'forest'}}%%",
    "%% a comment",
    "flowchart LR",
    "  a --> b",
    "  b -->",
  ].join("\n");
  // Mermaid read "flowchart LR" as its first line (the front matter, the directive and the
  // comment taken out), so its line 3 is the source's line 8, and the column past its end the
  // place after the line's last character.
  const error = Object.assign(new Error("Parse error on line 3:\nExpecting 'NODE'"), {
    hash: { loc: { first_line: 3, first_column: 7 } },
  });
  assertEquals(mermaidProblem(error, source), {
    message: "Parse error: Expecting 'NODE'",
    line: 8,
    column: 8,
  });
  // A place Mermaid names past the text it read is kept as it named it.
  const far = Object.assign(new Error("Parse error"), { hash: { loc: { first_line: 90 } } });
  assertEquals(mermaidProblem(far, source).line, 90);
});

Deno.test("hostile: a result whose lists are not lists, or whose places are not numbers", () => {
  // A list's place held by an object with a key "0", not a list.
  const listLike = { 0: { token: { startLine: 2 } } };
  const hostile = [
    { result: { lexerErrors: "x", parserErrors: listLike } },
    { result: { lexerErrors: [{ line: "2", column: 3 }] } },
    { result: { parserErrors: [{ token: { startLine: 0, startColumn: -1 } }] } },
    { result: null, hash: { loc: { first_line: 2, first_column: -4 } } },
  ];
  const places = hostile.map((value) => {
    const problem = mermaidProblem(value, "flowchart LR\n  a --> b");
    return [problem.line, problem.column];
  });
  assertEquals(places, [[null, null], [null, null], [null, null], [2, null]]);
});
