/**
 * @module
 *
 * Tests of how the build tools print: a line is written whole even when a stream takes it in
 * pieces, and a stream that takes nothing ends the write rather than hanging.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { type ByteWriter, formatTable, writeLine } from "../terminal.ts";
import { PROTOTYPE_WORDS } from "#test-kit";
import { writeLine as printingWriteLine } from "../printing.ts";

/**
 * A stream that takes at most `step` bytes a call and keeps what it was given.
 */
function slowStream(step: number): ByteWriter & { readonly text: () => string } {
  const chunks: Uint8Array[] = [];
  return {
    writeSync(bytes) {
      const taken = bytes.slice(0, step);
      chunks.push(taken);
      return taken.length;
    },
    text: () => chunks.map((chunk) => new TextDecoder().decode(chunk)).join(""),
  };
}

Deno.test("terminal: a line is written whole with its line break", () => {
  const stream = slowStream(1_000);
  writeLine(stream, "Budgets: 12 budgets, all well formed.");
  assertEquals(stream.text(), "Budgets: 12 budgets, all well formed.\n");
});

Deno.test("terminal: a stream that takes a few bytes at a time still gets every byte", () => {
  const stream = slowStream(3);
  const long = "x".repeat(10_000);
  writeLine(stream, long);
  assertEquals(stream.text(), `${long}\n`);
});

Deno.test("terminal: edge: empty text and text with markup are written as they are", () => {
  const stream = slowStream(64);
  writeLine(stream, "");
  writeLine(stream, "<script>alert(1)</script>");
  assertEquals(stream.text(), "\n<script>alert(1)</script>\n");
});

Deno.test("terminal: hostile: a stream that takes nothing ends the write", () => {
  let calls = 0;
  writeLine({
    writeSync: () => {
      calls++;
      return 0;
    },
  }, "never written");
  assertEquals(calls, 1);
});

Deno.test("formatTable: a header of every field, numbers on the right, text on the left", () => {
  assertEquals(
    formatTable([{ blocks: 1000, openMs: 12, name: "small" }, {
      blocks: 50_000,
      openMs: 7,
      name: "large one",
    }]),
    [
      "blocks  openMs  name",
      "  1000      12  small",
      " 50000       7  large one",
    ],
  );
});

Deno.test("formatTable: edge: no rows or no fields is no lines, and a missing field is blank", () => {
  assertEquals(formatTable([]), []);
  assertEquals(formatTable([{}, {}]), []);
  assertEquals(formatTable([{ a: 1 }, { b: "x" }]), ["a  b", "1", "   x"]);
});

Deno.test("formatTable: hostile: odd values print as text and never throw", () => {
  const circular: Record<string, unknown> = {};
  circular["self"] = circular;
  const lines = formatTable([{
    big: 10n,
    nested: { a: [1] },
    circular,
    markup: "<script>x</script>",
    none: null,
    infinite: Number.POSITIVE_INFINITY,
  }]);
  assertEquals(
    lines[1],
    `10   {"a":[1]}  (unreadable)  <script>x</script>  null  Infinity`,
  );
  const named = formatTable([Object.fromEntries(PROTOTYPE_WORDS.map((word) => [word, word]))]);
  assertEquals(named.length, 2);
});

Deno.test("printing: the line printer imports nothing, so Storybook's scripts resolve it", async () => {
  const source = await Deno.readTextFile(new URL("../printing.ts", import.meta.url));
  assertEquals(source.match(/^\s*(import|export .* from)\b/gm), null);
  // The terminal's writer is the printing file's, not a second copy.
  assertEquals(writeLine, printingWriteLine);
});

Deno.test("formatTable: hostile: a value that fails for a reason of its own says what it threw", () => {
  // JSON refusing a value is a TypeError and prints as unreadable; a toJSON or a getter that
  // breaks is the value's own, and the cell names the kind of thing it threw, never reading it.
  const thrower = {
    toJSON: () => {
      throw new RangeError("no");
    },
  };
  const thrownText: unknown = "a text";
  const texts = {
    toJSON: () => {
      throw thrownText;
    },
  };
  const cyclic: Record<string, unknown> = {};
  cyclic["self"] = cyclic;
  const rows = formatTable([{ cell: thrower }, { cell: texts }, { cell: cyclic }]).join("\n");
  assertStringIncludes(rows, "(unreadable: a object thrown)");
  assertStringIncludes(rows, "(unreadable: a string thrown)");
  assertStringIncludes(rows, "(unreadable)");
});
