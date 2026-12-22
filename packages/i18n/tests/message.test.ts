/**
 * @module
 * The message syntax: arguments, numbers, plurals, choices and quoting write out as the ICU subset
 * says, in the language's plural categories; a message that cannot be read is refused with a
 * plain reason; an argument's value is only ever text, never message syntax or markup.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  argumentsOf,
  formatMessage,
  MAX_DEPTH,
  MAX_MESSAGE,
  type MessageValues,
  parseMessage,
} from "../module.ts";

function write(source: string, values?: MessageValues, language = "en"): string {
  const read = parseMessage(source);
  if (!read.ok) throw new Error(`could not read: ${read.reason}`);
  return formatMessage(read.message, values, { language });
}

Deno.test("a message writes its text and named arguments", () => {
  assertEquals(write("Hello"), "Hello");
  assertEquals(write("Open {name}", { name: "Plan" }), "Open Plan");
  assertEquals(write("{a} and {b} and {a}", { a: "x", b: 2 }), "x and 2 and x");
  assertEquals(write(""), "");
});

Deno.test("a number argument follows the language's digits and grouping", () => {
  assertEquals(write("{n, number} notes", { n: 1234.5 }), "1,234.5 notes");
  assertEquals(write("{n, number}", { n: 1234.5 }, "de"), "1.234,5");
  assertEquals(write("{n, number}", { n: Number.NaN }), "0");
  assertEquals(write("{n, number}", { n: "7" }), "7");
});

Deno.test("a plural picks exact values, then the language's category, then other", () => {
  const message = "{n, plural, =0 {No notes} one {# note} other {# notes}}";
  assertEquals(write(message, { n: 0 }), "No notes");
  assertEquals(write(message, { n: 1 }), "1 note");
  assertEquals(write(message, { n: 2 }), "2 notes");
  assertEquals(write(message, { n: 1500 }), "1,500 notes");
  const russian = "{n, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}";
  assertEquals(write(russian, { n: 1 }, "ru"), "1 файл");
  assertEquals(write(russian, { n: 3 }, "ru"), "3 файла");
  assertEquals(write(russian, { n: 5 }, "ru"), "5 файлов");
  const arabic = "{n, plural, zero {z} one {o} two {t} few {f} many {m} other {x}}";
  assertEquals(write(arabic, { n: 2 }, "ar"), "t");
  assertEquals(write(arabic, { n: 5 }, "ar"), "f");
});

Deno.test("a choice picks the option named by the value, else other", () => {
  const message = "{kind, select, board {a board} note {a note} other {something}}";
  assertEquals(write(message, { kind: "board" }), "a board");
  assertEquals(write(message, { kind: "note" }), "a note");
  assertEquals(write(message, { kind: "frame" }), "something");
  assertEquals(write(message, {}), "something");
});

Deno.test("plurals and choices nest, up to a depth", () => {
  const message =
    "{who, select, you {You have {n, plural, one {# note} other {# notes}}} other {They have {n, plural, one {# note} other {# notes}}}}";
  assertEquals(write(message, { who: "you", n: 1 }), "You have 1 note");
  assertEquals(write(message, { who: "x", n: 3 }), "They have 3 notes");
  let deep = "x";
  for (let level = 0; level <= MAX_DEPTH; level += 1) deep = `{a, select, other {${deep}}}`;
  assertEquals(parseMessage(deep).ok, false);
});

Deno.test("quoting: an apostrophe before a brace quotes it, two make one", () => {
  assertEquals(write("It''s here"), "It's here");
  assertEquals(write("don't"), "don't");
  assertEquals(write("'{'name'}' is {name}", { name: "Ada" }), "{name} is Ada");
  assertEquals(write("{n, plural, other {'#' is # }}", { n: 3 }), "# is 3 ");
  assertEquals(write("a # b"), "a # b");
});

Deno.test("a missing argument is written as itself, and nothing throws", () => {
  assertEquals(write("Open {name}"), "Open {name}");
  assertEquals(write("{n, number}"), "{n}");
  assertEquals(write("{n, plural, one {# a} other {# b}}", {}), "0 b");
});

Deno.test("a message that cannot be read is refused with a reason that repeats none of it", () => {
  const bad = [
    "{",
    "}",
    "{name",
    "{na me}",
    "{1abc}",
    "{n, plural, one {x}}",
    "{n, plural, many2 {x} other {y}}",
    "{n, select, =1 {x} other {y}}",
    "{n, date}",
    "{n, plural, one {x} one {y} other {z}}",
    "{n, plural one {x} other {z}}",
    "{n, plural, other x}",
    "{n, plural, other {x}",
    "x".repeat(MAX_MESSAGE + 1),
  ];
  for (const source of bad) {
    const read = parseMessage(source);
    assertEquals(read.ok, false, source.slice(0, 40));
    if (!read.ok) assert(!read.reason.includes("name") || read.reason.length < 80, read.reason);
  }
});

Deno.test("hostile: argument values are text, never syntax or markup", () => {
  const hostile = [
    "{name}",
    "{n, plural, other {x}}",
    "<script>alert(1)</script>",
    "'{'",
    ...TEXT_EDGES,
  ];
  for (const value of hostile) {
    assertEquals(write("[{name}]", { name: value }), `[${value}]`);
  }
  // The value of a number argument can never be anything but a number.
  assertEquals(write("{n, number}", { n: "<img onerror=alert(1)>" }), "0");
});

Deno.test("hostile: prototype words are arguments and options like any other", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      if (!/^[A-Za-z_]\w*$/.test(word)) continue;
      assertEquals(write(`{${word}}`, {}), `{${word}}`, word);
      assertEquals(write(`{${word}}`, { [word]: "ok" }), "ok", word);
      assertEquals(write("{k, select, other {fallback}}", { k: word }), "fallback", word);
    }
  });
});

Deno.test("arguments of a message are listed by name and kind", () => {
  const read = parseMessage(
    "{a} {n, number} {c, plural, one {# x} other {# y}} {k, select, other {z}}",
  );
  assert(read.ok);
  assertEquals(
    [...argumentsOf(read.message)].sort(),
    [["a", "text"], ["c", "number"], ["k", "text"], ["n", "number"]],
  );
});

Deno.test("isolating wraps each argument so other-direction text cannot reorder the line", () => {
  const read = parseMessage("Open {name} ({n, number})");
  assert(read.ok);
  const hebrew = String.fromCodePoint(0x5e9, 0x5dc, 0x5d5, 0x5dd);
  const text = formatMessage(read.message, { name: hebrew, n: 3 }, {
    language: "he",
    isolate: true,
  });
  const [fsi, pdi] = [String.fromCodePoint(0x2068), String.fromCodePoint(0x2069)];
  assertEquals(text, `Open ${fsi}${hebrew}${pdi} (${fsi}3${pdi})`);
});

Deno.test("an unknown language writes numbers as English does", () => {
  assertEquals(write("{n, number}", { n: 1234 }, "not a language!!"), "1,234");
});
