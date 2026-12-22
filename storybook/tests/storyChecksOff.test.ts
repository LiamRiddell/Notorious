import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";

/**
 * The repository's root, as a path.
 */
const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * The text of a story file before its first import: its module comment.
 */
export function leadingComment(source: string): string {
  const end = source.search(/^import /m);
  return end === -1 ? source : source.slice(0, end);
}

/**
 * Whether a story file sets a story check in its parameters.
 */
export function setsStoryChecks(source: string): boolean {
  return /\bstoryChecks\s*:/.test(leadingComment("") + source.slice(leadingComment(source).length));
}

/**
 * Whether a file that sets a story check also says why in its module comment, which must name
 * `storyChecks` and be longer than the bare name.
 */
export function givesItsReason(source: string): boolean {
  const comment = leadingComment(source);
  return /storyChecks/.test(comment) && comment.replace(/\s+/g, " ").length > 120;
}

Deno.test("story checks off: a file that switches a check off says why in its module comment", async () => {
  const missing: string[] = [];
  for await (const folder of Deno.readDir(join(ROOT, "packages"))) {
    if (!folder.isDirectory) continue;
    const stories = join(ROOT, "packages", folder.name, "stories");
    const entries = await Array.fromAsync(Deno.readDir(stories)).catch((error: unknown) => {
      if (error instanceof Deno.errors.NotFound) return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isFile || !/\.stories\.tsx?$/.test(entry.name)) continue;
      const source = await Deno.readTextFile(join(stories, entry.name));
      if (setsStoryChecks(source) && !givesItsReason(source)) missing.push(entry.name);
    }
  }
  assertEquals(missing, []);
});

Deno.test("story checks off: the rule tells a reason from a bare switch", () => {
  const reasoned = "/**\n * @module\n * " +
    "The proof plants regions on purpose and opts out (`storyChecks`) so ".repeat(3) +
    "\n */\nimport x";
  assert(givesItsReason(reasoned));
  assert(!givesItsReason("/** @module short */\nimport x"));
  assert(
    !givesItsReason(
      "import x\n/** storyChecks in a later comment, long enough ".padEnd(300, "x") + "*/",
    ),
  );
  assert(setsStoryChecks('import x\nparameters: { storyChecks: { "a": "off" } }'));
  assert(!setsStoryChecks("import x\nconst none = 1;"));
  assert(!setsStoryChecks("/** storyChecks: in the module comment only */\nimport x"));
});
