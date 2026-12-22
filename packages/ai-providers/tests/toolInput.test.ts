/**
 * @module
 * Reading what a model sends for a call: names are plain identifiers and never prototype names,
 * and arguments are one bounded JSON object with no prototype key at any depth.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { isNotoriousError } from "@notorious/validation/errors";
import {
  isToolName,
  MAX_TOOL_INPUT_CHARACTERS,
  MAX_TOOL_INPUT_DEPTH,
  readToolInput,
} from "../src/toolInput.ts";

Deno.test("isToolName: plain names pass, prototype and odd names do not", () => {
  for (const name of ["board_block_move", "a", "_x", "A1_b2", "x".repeat(64)]) {
    assert(isToolName(name), name);
  }
  const refused = [
    "",
    "x".repeat(65),
    "1abc",
    "a-b",
    "a b",
    "a.b",
    "__proto__",
    "constructor",
    "prototype",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "аbc",
    "a\u0000b",
    "a\n",
  ];
  for (const name of refused) assert(!isToolName(name), JSON.stringify(name));
});

Deno.test("readToolInput: an object is read into a fresh one", () => {
  const read = readToolInput('{"id":"b1","x":120,"nested":{"a":[1,2,{"b":null}]}}');
  assertEquals(read, { id: "b1", x: 120, nested: { a: [1, 2, { b: null }] } });
  assertEquals(Object.getPrototypeOf(read), Object.prototype);
});

Deno.test("readToolInput: no arguments is an empty object", () => {
  assertEquals(readToolInput(""), {});
  assertEquals(readToolInput("  \n"), {});
});

const HOSTILE = [
  '{"__proto__":{"admin":true}}',
  '{"a":{"b":[{"constructor":1}]}}',
  '{"prototype":1}',
  "[]",
  "[1]",
  "1",
  '"text"',
  "true",
  "null",
  "{",
  "{'a':1}",
  '{"a":1}{"b":2}',
  "[".repeat(MAX_TOOL_INPUT_DEPTH + 5) + "]".repeat(MAX_TOOL_INPUT_DEPTH + 5),
  `{"a":${"[".repeat(MAX_TOOL_INPUT_DEPTH + 2)}1${"]".repeat(MAX_TOOL_INPUT_DEPTH + 2)}}`,
];

for (const text of HOSTILE) {
  Deno.test(`readToolInput refuses ${JSON.stringify(text.slice(0, 32))}`, () => {
    const error = assertThrows(() => readToolInput(text));
    assert(isNotoriousError(error, "model.request-refused"));
  });
}

Deno.test("readToolInput: the longest input passes and one character more is refused", () => {
  const filler = "a".repeat(MAX_TOOL_INPUT_CHARACTERS - 8);
  assertEquals(Object.keys(readToolInput(`{"t":"${filler}"}`)), ["t"]);
  assertThrows(() => readToolInput(`{"t":"${filler}a"}`));
});

Deno.test("readToolInput: a refusal never carries the text it refused", () => {
  const error = assertThrows(() => readToolInput('{"secret":"sk-abc123","__proto__":1}'));
  assert(error instanceof Error && !error.message.includes("sk-abc123"));
  assertEquals(JSON.stringify(isNotoriousError(error) ? error.context : {}), "{}");
});

Deno.test("readToolInput: script-shaped text is data and is kept as written", () => {
  const text = "<img src=x onerror=alert(1)>`${Deno.exit()}`";
  assertEquals(readToolInput(JSON.stringify({ title: text }))["title"], text);
});
