/**
 * The line a build prints about the page's size (ADR-0475).
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { pageSizeLine } from "../pageSize.ts";

Deno.test("page size line: names the files, the total and the share of the shell's bound", () => {
  const line = pageSizeLine({ script: 7_907_743, second: 429_197, styles: 747_726 });
  assertStringIncludes(line, "page files 9.08 MB");
  assertStringIncludes(line, "script 7.91");
  assertStringIncludes(line, "54 percent of the shell's 16.78 MB page bound");
});

Deno.test("page size line: an empty build and a huge one print numbers, never throw", () => {
  assertStringIncludes(pageSizeLine({ script: 0, second: 0, styles: 0 }), "0 percent");
  assertEquals(
    pageSizeLine({ script: 1e12, second: 0, styles: 0 }).includes("percent"),
    true,
  );
});
