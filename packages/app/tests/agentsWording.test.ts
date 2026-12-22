/**
 * @module
 * The app says agents, never AI (ADR-0065). Every source file of the app is read with its
 * comments taken out, and "AI" as a word anywhere in what is left (a string, a label, JSX text)
 * fails the test, naming the file and the line.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join, relative } from "@std/path";

/**
 * The folder whose files make the app's words.
 */
const APP_SOURCES = new URL("../src/", import.meta.url);

/**
 * "AI" as a whole word, in capitals: "AIR", "MAIN" and "said" are other words.
 */
const AI_WORD = /(?<![A-Za-z0-9_])AI(?![A-Za-z0-9_])/;

/**
 * The source with every comment replaced by spaces, keeping lines where they were. Strings and
 * template literals are kept whole, so "//" inside a string such as an address is not taken for
 * a comment.
 */
function withoutComments(source: string): string {
  let result = "";
  let index = 0;
  while (index < source.length) {
    const two = source.slice(index, index + 2);
    if (two === "//" || two === "/*") {
      const close = two === "//" ? source.indexOf("\n", index) : source.indexOf("*/", index + 2);
      const stop = close === -1 ? source.length : two === "//" ? close : close + 2;
      // Keep the line breaks, so a finding still names its line.
      result += source.slice(index, stop).replace(/[^\n]/g, " ");
      index = stop;
      continue;
    }
    const character = source[index] ?? "";
    if (character === '"' || character === "'" || character === "`") {
      const stop = endOfString(source, index);
      result += source.slice(index, stop);
      index = stop;
      continue;
    }
    result += character;
    index++;
  }
  return result;
}

/**
 * Where the string that opens at `start` ends: after its closing quote, or at the end of the
 * source when it is never closed. A backslash escapes the next character.
 */
function endOfString(source: string, start: number): number {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length) {
    const character = source[index];
    if (character === "\\") index += 2;
    else if (character === quote) return index + 1;
    else index++;
  }
  return source.length;
}

/**
 * The lines of `source`, numbered from 1, that say "AI" outside comments.
 */
function linesSayingAi(source: string): number[] {
  return withoutComments(source).split("\n").flatMap((line, index) =>
    AI_WORD.test(line) ? [index + 1] : []
  );
}

Deno.test("agents wording: a string, a label or JSX text that says AI is found", () => {
  assertEquals(linesSayingAi(`const title = "Bring your AI";`), [1]);
  assertEquals(linesSayingAi(`<p>\n  Ask AI\n</p>`), [2]);
  assertEquals(linesSayingAi("const label = `Ask ${who} AI`;"), [1]);
  assertEquals(linesSayingAi(`const a = 'AI';`), [1]);
  assertEquals(linesSayingAi(`const url = "http://x/"; const word = "AI";`), [1]);
});

Deno.test("agents wording: comments, other words and escaped quotes are not findings", () => {
  assertEquals(linesSayingAi(`// Ask AI\nconst x = 1;`), []);
  assertEquals(linesSayingAi(`/* AI\n AI */ const x = "MAIN AIR said";`), []);
  assertEquals(linesSayingAi(`const x = "a \\" // AI";`), [1]);
  assertEquals(linesSayingAi(`const x = "AIs"; const y = "_AI"; const z = "AI2";`), []);
  assertEquals(linesSayingAi(""), []);
  // An unclosed string or comment ends at the end of the source, never past it.
  assertEquals(linesSayingAi(`const x = "AI`), [1]);
  assertEquals(linesSayingAi(`/* AI`), []);
});

Deno.test("agents wording: a long or hostile source is read in one pass", () => {
  const long = `const x = "${"a".repeat(200_000)}";\n`.repeat(5) + `const y = "AI";`;
  assertEquals(linesSayingAi(long), [6]);
  assertEquals(linesSayingAi("\\".repeat(10_001) + `"AI"`), [1]);
  assertEquals(linesSayingAi(`"__proto__" "constructor"`), []);
});

/**
 * Every script under `folder`, at any depth.
 */
async function sourceFiles(folder: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) files.push(...await sourceFiles(path));
    else if (entry.isFile && /\.tsx?$/.test(entry.name)) files.push(path);
  }
  return files;
}

Deno.test("agents wording: nothing the app shows says AI (ADR-0065)", async () => {
  const folder = fromFileUrl(APP_SOURCES);
  const findings: string[] = [];
  const files = await sourceFiles(folder);
  for (const path of files) {
    const lines = linesSayingAi(await Deno.readTextFile(path));
    for (const line of lines) findings.push(`${relative(folder, path)}:${line}`);
  }
  assert(files.length > 20, "the app's sources were found");
  assertEquals(findings, [], "say agents, never AI");
});
