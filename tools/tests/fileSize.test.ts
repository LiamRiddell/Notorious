/**
 * The `file-size` rule (#1541): a shipped source file holds at most 1,000 lines, today's longer
 * files are listed with their lengths and may not grow, a listed file that is back under the limit
 * or gone must leave the list, and tests, stories, fixtures and declaration files are not read.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  checkFileSize,
  fileSizeIsChecked,
  linesOf,
  MAX_FILE_LINES,
  staleEntries,
} from "../style/fileSize.ts";
import { checkRepository, readOversized, REPOSITORY_ROOT } from "../style/main.ts";

/**
 * A text of `count` lines.
 */
const lines = (count: number): string => "x\n".repeat(count);

Deno.test("linesOf: counts breaks, and a last line with no break", () => {
  assertEquals(linesOf(""), 0);
  assertEquals(linesOf("a"), 1);
  assertEquals(linesOf("a\n"), 1);
  assertEquals(linesOf("a\nb"), 2);
  assertEquals(linesOf("a\r\nb\r\n"), 2);
  assertEquals(linesOf("\n\n\n"), 3);
});

Deno.test("fileSizeIsChecked: shipped TypeScript only", () => {
  // What ships is read; tests, stories, fixtures, generated and declaration files are not.
  for (
    const path of [
      "packages/app/src/store.ts",
      "apps/desktop/main.ts",
      "tools/style/main.ts",
      "a.tsx",
    ]
  ) {
    assert(fileSizeIsChecked(path), path);
  }
  for (
    const path of [
      "packages/app/tests/store.test.ts",
      "packages/app/stories/labs.stories.tsx",
      "packages/model/tests/fixtures/x.ts",
      "packages/ui/src/kit/index.d.ts",
      "packages/app/src/generated/x.ts",
      "docs/readme.md",
      "deno.json",
    ]
  ) {
    assert(!fileSizeIsChecked(path), path);
  }
  for (const odd of [...PROTOTYPE_WORDS, ...TEXT_EDGES, ...PATH_ESCAPES]) {
    assert(!fileSizeIsChecked(odd) || /\.tsx?$/.test(odd), odd);
  }
});

Deno.test("checkFileSize: a file at the limit passes and one past it is named, with where it starts to be too long", () => {
  assertEquals(checkFileSize("a.ts", lines(MAX_FILE_LINES), {}), []);
  const [found] = checkFileSize("a.ts", lines(MAX_FILE_LINES + 1), {});
  assert(found !== undefined);
  assertEquals([found.rule, found.line], ["file-size", MAX_FILE_LINES + 1]);
});

Deno.test("checkFileSize: a listed file may stay or shrink, may not grow, and leaves the list under the limit", () => {
  const listed = { "big.ts": 1_500 };
  assertEquals(checkFileSize("big.ts", lines(1_500), listed), []);
  assertEquals(checkFileSize("big.ts", lines(1_200), listed), []);
  assertEquals(checkFileSize("big.ts", lines(1_501), listed).length, 1);
  const back = checkFileSize("big.ts", lines(900), listed);
  assertEquals(back.length, 1);
  assert(back[0]?.message.includes("take it off"));
});

Deno.test("checkFileSize: a prototype name is no listed file", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(checkFileSize(word, lines(MAX_FILE_LINES + 1), {}).length, 1, word);
  }
});

Deno.test("staleEntries: a listed file that is gone is named", () => {
  const found = staleEntries({ "gone.ts": 1_100, "here.ts": 1_100 }, new Set(["here.ts"]));
  assertEquals(found.length, 1);
  assert(found[0]?.message.includes("gone.ts"));
});

Deno.test("the repository: every listed file exists and is still over the limit, and an empty list is valid", async () => {
  // An empty list is the goal state (#3655), so the list is read and may hold nothing.
  const listed = await readOversized(REPOSITORY_ROOT);
  for (const path of Object.keys(listed)) {
    const text = await Deno.readTextFile(join(REPOSITORY_ROOT, path)).catch((error: unknown) =>
      fallbackWhenExpected(error, null, Deno.errors.NotFound)
    );
    assert(text !== null, `${path} is listed and gone`);
    assert(linesOf(text) > MAX_FILE_LINES, `${path} is listed and back under the limit`);
  }
});

Deno.test("the repository: no file over the limit is missing from the list and none grew", async () => {
  const sizes = (await checkRepository(REPOSITORY_ROOT)).filter((found) =>
    found.rule === "file-size"
  );
  assertEquals(sizes, []);
});
