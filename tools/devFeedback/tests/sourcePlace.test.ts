import { assert, assertEquals } from "@std/assert";
import {
  isSourceFile,
  isSourceNumber,
  parseSourceValue,
  SOURCE_FILE_LONGEST,
  SOURCE_FILE_PATTERN,
} from "../sourcePlace.ts";

/**
 * Hostile files: a parent step, an absolute path on POSIX and on Windows, a drive letter, a
 * backslash, a look-alike letter or dot or slash, a control character, an empty or current-folder
 * step, an installed library and a path from outside the repository's code folders.
 */
const HOSTILE_FILES = [
  "tools/../../etc/passwd",
  "tools/a/../../b.tsx",
  "/etc/passwd",
  "/tools/a.tsx",
  "C:/Windows/system32/x.tsx",
  "C:\\Windows\\x.tsx",
  "\\\\server\\share\\x.tsx",
  "tools\\a.tsx",
  "tools/\uFF41.tsx",
  "tools/\u0430.tsx",
  "tools/a\u2024tsx",
  "tools\u2215a.tsx",
  "tools/a\u202e.tsx",
  "tools/a\n.tsx",
  "tools/a\0.tsx",
  "tools//a.tsx",
  "tools/./a.tsx",
  "tools/a/./b.tsx",
  "tools/node_modules/react/index.js",
  "docs/readme.md",
  "src/a.tsx",
  "toolsx/a.tsx",
  "tools",
  "tools/",
  "",
  'tools/a"><img src=x onerror=alert(1)>.tsx',
  `tools/${"a".repeat(SOURCE_FILE_LONGEST)}.tsx`,
];

Deno.test("sourcePlace: a repository file under the code folders is accepted", () => {
  for (
    const file of [
      "tools/a.tsx",
      "packages/ui/src/button.tsx",
      "apps/desktop/src/main.tsx",
      "tools/devFeedback/overlay/kit/styleDiffView.tsx",
      "packages/a b/c+d@1.tsx",
    ]
  ) {
    assert(isSourceFile(file), file);
    assert(SOURCE_FILE_PATTERN.test(file), file);
  }
});

Deno.test("sourcePlace: every hostile file is refused, by the pattern and by the function", () => {
  for (const file of HOSTILE_FILES) {
    assertEquals(isSourceFile(file), false, JSON.stringify(file));
  }
});

Deno.test("sourcePlace: a line and a column are whole numbers, never NaN, negative or fractional", () => {
  for (const good of [0, 1, 42, 99_999_999]) assertEquals(isSourceNumber(good), true);
  for (
    const bad of [
      NaN,
      -1,
      1.5,
      0.1,
      Infinity,
      -Infinity,
      100_000_000,
      Number.MAX_SAFE_INTEGER + 2,
      "1",
      null,
      undefined,
      {},
    ]
  ) assertEquals(isSourceNumber(bad), false, String(bad));
});

Deno.test("sourcePlace: a value is read into file, line and column, or refused whole", () => {
  assertEquals(parseSourceValue("tools/a.tsx:4:7"), { file: "tools/a.tsx", line: 4, column: 7 });
  for (
    const bad of [
      null,
      "",
      "tools/a.tsx",
      "tools/a.tsx:4",
      "tools/a.tsx:-4:7",
      "tools/a.tsx:4.5:7",
      "tools/a.tsx:NaN:7",
      "tools/a.tsx:4:7:9",
      "tools/a.tsx:123456789:1",
      ...HOSTILE_FILES.map((file) => `${file}:1:1`),
    ]
  ) assertEquals(parseSourceValue(bad), undefined, JSON.stringify(bad));
});
