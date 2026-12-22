import { assert, assertEquals, assertThrows } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  isVaultPath,
  MAX_PATH_DEPTH,
  MAX_PATH_LENGTH,
  parseVaultPath,
  VaultPathError,
} from "../module.ts";

Deno.test("parseVaultPath accepts the names the vault format uses", () => {
  for (
    const path of [
      "notorious.json",
      "tree",
      "docs/01JB8Q6Z3V4K5M6N7P8Q9R0S1T/doc.json",
      "docs/01JB8Q6Z3V4K5M6N7P8Q9R0S1T/changes/01JB8Q6Z3V4K5M6N7P8Q9R0S1T/000001.chg",
      "blobs/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08.png",
    ]
  ) {
    assert(isVaultPath(path), path);
  }
  assertEquals(parseVaultPath("a/b.c"), ["a", "b.c"]);
});

Deno.test("parseVaultPath refuses every path escape", () => {
  for (const escape of PATH_ESCAPES) {
    assertThrows(() => parseVaultPath(escape), VaultPathError, undefined, escape);
  }
});

Deno.test("parseVaultPath refuses dot names, empty segments and trailing dots", () => {
  for (const path of [".", "./a", "a/./b", ".hidden", "a//b", "a/", "/a", "a.", "a/b."]) {
    assertThrows(() => parseVaultPath(path), VaultPathError, undefined, path);
  }
});

Deno.test("parseVaultPath refuses odd Unicode: zero-width, direction overrides, look-alikes, NUL", () => {
  for (const text of TEXT_EDGES) assert(!isVaultPath(text), JSON.stringify(text.slice(0, 20)));
  for (const path of ["caf\u00e9", "\u0430bc", "a\u200bb", "\u202eexe.txt", "Ｆull", "١٢٣"]) {
    assert(!isVaultPath(path), path);
  }
});

Deno.test("parseVaultPath refuses names Windows reserves, in any case and with an extension", () => {
  for (const name of ["CON", "con", "nul.txt", "COM1", "lpt9.log", "Aux"]) {
    const error = assertThrows(() => parseVaultPath(`docs/${name}`), VaultPathError);
    assertEquals(error.problem, "reserved_name");
  }
  assert(isVaultPath("console"));
});

Deno.test("parseVaultPath enforces the length and depth limits exactly", () => {
  const deep = Array.from({ length: MAX_PATH_DEPTH }, () => "a").join("/");
  assert(isVaultPath(deep));
  assertEquals(assertThrows(() => parseVaultPath(deep + "/a"), VaultPathError).problem, "too_deep");
  assertEquals(
    assertThrows(() => parseVaultPath("a".repeat(MAX_PATH_LENGTH + 1)), VaultPathError).problem,
    "too_long",
  );
  assert(isVaultPath("a".repeat(128)));
  assert(!isVaultPath("a".repeat(129)));
});

Deno.test("parseVaultPath refuses anything that is not text, and prototype words pass only as plain names", () => {
  for (const value of VALUE_EDGES.filter((value) => typeof value !== "string")) {
    assertEquals(assertThrows(() => parseVaultPath(value), VaultPathError).problem, "not_text");
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(isVaultPath(word), /^[A-Za-z0-9]/.test(word), word);
  }
});

Deno.test("a refused path's message is cut so a huge path cannot flood a log", () => {
  const error = assertThrows(() => parseVaultPath("x".repeat(100_000)), VaultPathError);
  assert(error.message.length < 400);
});
