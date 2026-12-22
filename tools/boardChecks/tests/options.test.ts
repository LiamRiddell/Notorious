import { assertEquals, assertThrows } from "@std/assert";
import { resolve } from "@std/path";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import { CHECK_NAMES, isCheckName, readOptions } from "../options.ts";

Deno.test("board check options: no arguments run every check on the default page", () => {
  const options = readOptions([]);
  assertEquals(options.origin, "http://127.0.0.1:47600");
  assertEquals(options.out, resolve(".board-check-out"));
  assertEquals(options.only, [...CHECK_NAMES]);
});

Deno.test("board check options: origin, out and only are read, and a check named twice runs once", () => {
  const options = readOptions([
    "--origin",
    "http://127.0.0.1:47500",
    "--out",
    "evidence",
    "--only",
    "undo, sticky,undo",
  ]);
  assertEquals(options.origin, "http://127.0.0.1:47500");
  assertEquals(options.out, resolve("evidence"));
  assertEquals(options.only, ["undo", "sticky"]);
});

Deno.test("board check options: a missing value, an unknown flag and an unknown check are refused by name", () => {
  assertThrows(() => readOptions(["--origin"]), ArgumentError, "--origin needs a value");
  assertThrows(() => readOptions(["--out", "--only"]), ArgumentError, "--out needs a value");
  assertThrows(() => readOptions(["--bogus", "x"]), ArgumentError, "unknown option --bogus");
  assertThrows(() => readOptions(["--only", "undo,fly"]), ArgumentError, "unknown check fly");
  assertThrows(() => readOptions(["--only", ""]), ArgumentError, "unknown check ");
});

Deno.test("board check options: hostile check names are no checks", () => {
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(isCheckName(word), false, JSON.stringify(word));
    assertThrows(() => readOptions(["--only", word]), ArgumentError);
  }
  for (const name of CHECK_NAMES) assertEquals(isCheckName(name), true);
});
