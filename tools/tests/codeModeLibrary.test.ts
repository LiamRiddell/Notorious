/**
 * Code Mode's generated library module is exactly the pinned TypeScript's ES2022 files (ADR-0413).
 */
import { assertEquals } from "@std/assert";
import {
  ES_LIBRARY,
  ROOT_LIBRARY,
} from "../../packages/mcp-code-mode/src/checker/generated/esLibrary.ts";
import { LIBRARY_SOURCE, libraryFiles, ROOT_LIBRARY as TOOL_ROOT } from "../codeModeLibrary.ts";

const root = new URL("../../", import.meta.url);

Deno.test("code mode library: the generated files are the pinned TypeScript's", () => {
  const pinned = libraryFiles(
    TOOL_ROOT,
    (name) => Deno.readTextFileSync(new URL(`${LIBRARY_SOURCE}${name}`, root)),
  );
  assertEquals(ROOT_LIBRARY, TOOL_ROOT);
  assertEquals(
    Object.keys(ES_LIBRARY).sort(),
    [...pinned.keys()].sort(),
    "run `deno task code-mode:library`",
  );
  for (const [name, text] of pinned) assertEquals(ES_LIBRARY[name], text, name);
});

Deno.test("code mode library: references are followed once each, and a loop ends", () => {
  const files = new Map([["lib.a.d.ts", '/// <reference lib="b" />'], [
    "lib.b.d.ts",
    '/// <reference lib="a" />',
  ]]);
  const read = libraryFiles("lib.a.d.ts", (name) => files.get(name) ?? "");
  assertEquals([...read.keys()], ["lib.a.d.ts", "lib.b.d.ts"]);
});
