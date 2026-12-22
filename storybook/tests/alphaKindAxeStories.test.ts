/**
 * @module
 * The axe pass on every alpha kind's stories (#1888). The Storybook preview fails every story that
 * has an accessibility violation (`a11y: { test: "error" }` in `storybook/configuration/preview.tsx`),
 * in both themes, so a kind's stories are clean unless something turns the check off. This test reads
 * every story file, every story harness file, the dev feedback tool's stories and the preview (which has its own test, since the addon's
 * name sits in `main.ts`), and
 * fails on any `a11y` token that is not exactly that one form, any unknown tag on a story, and any
 * story that turns the check off or narrows it without being listed here by name with its reason.
 * The reading is `axeSwitches.ts`, tried below on every way found to turn the check off.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join, relative } from "@std/path";
import { axeSwitchesIn, blankComments, strangeTagsIn } from "./axeSwitches.ts";

/**
 * The repository root.
 */
const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * Where stories live, as Storybook's configuration loads them: every package's `stories` folder, and
 * the dev feedback tool's.
 */
const STORY_FOLDERS: readonly string[] = ["packages", "tools/devFeedback/stories"];

/**
 * Where code that stories share lives, which is read for the same tokens since a constant defined
 * there can stand for the parameters of many stories.
 */
const SHARED_FOLDERS: readonly string[] = ["storybook/harness"];

/**
 * The stories that turn the check off or narrow it, as `file::export name`, each with the reason a
 * reviewer accepted. A story is listed by name, so one switched off in place of another fails.
 */
const ALLOWED: Readonly<Record<string, string>> = Object.freeze({
  "packages/app/stories/moreContrastDisabled.stories.tsx::Dimmed":
    "WCAG exempts a disabled component from its contrast minimum and the dimming of disabled parts under More contrast is the cue the story tests, so only the color contrast rule is off, for this one story (#3071).",
  "packages/app/stories/titleBar.stories.tsx::Inactive":
    "WCAG exempts an inactive component from its contrast minimum and the kit chose 3 to 1 for the dimmed bar on purpose, so only the color contrast rule is off, for this one story.",
  "packages/canvas/stories/board.stories.tsx::LargestCommentBoard":
    "A pan and zoom budget board with 10,000 comment pins, where the checker took 75 seconds over 10,000 buttons; the pin is one component, checked in the comment stories.",
  "packages/canvas/stories/board.stories.tsx::ThousandCommentBoard":
    "The same pin layer at 1,000 pins against the same budget, which the checker also slows; the pin is checked in the comment stories.",
  "packages/canvas/stories/board.stories.tsx::OneGroupOfFiveThousandBoard":
    "A hover reading board with one group of 5,000 members; the story writes no reason, so this is the likely one (a checker over thousands of buttons), and the group's words are checked in the group stories.",
});

/**
 * Words that stand for no reason.
 */
const EMPTY_REASON = /\b(todo|tbd|fixme|later|n\/a|skip|temporary|flaky|because)\b/i;

/**
 * The files under `folder` with an extension of code, skipping installed packages and hidden folders.
 */
async function codeFiles(folder: string): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      found.push(...await codeFiles(path));
    } else if (/\.tsx?$/.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

/**
 * The repository path of `file`, with forward slashes.
 */
function shown(file: string): string {
  return relative(ROOT, file).replaceAll("\\", "/");
}

/**
 * The switches of every file as `file::story`, and the unknown tags of every story file as
 * `file::story tags`.
 */
async function everythingFound(): Promise<string[]> {
  const found: string[] = [];
  for (const folder of STORY_FOLDERS) {
    const root = join(ROOT, folder);
    for (const file of await codeFiles(root)) {
      const path = shown(file);
      if (!path.includes("/stories/") && !path.startsWith("tools/devFeedback/stories/")) continue;
      const source = await Deno.readTextFile(file);
      for (const one of axeSwitchesIn(source)) found.push(`${path}::${one.story}`);
      for (const one of strangeTagsIn(source)) found.push(`${path}::${one.story} tags`);
    }
  }
  for (const folder of SHARED_FOLDERS) {
    for (const file of await codeFiles(join(ROOT, folder))) {
      for (const one of axeSwitchesIn(await Deno.readTextFile(file))) {
        found.push(`${shown(file)}::${one.story}`);
      }
    }
  }
  return found.sort();
}

Deno.test("every way found to turn axe off is seen", () => {
  // Each entry is the source of a story file written one way that Storybook 10.6.1 honors or that
  // would hide a switch from a simpler reading; the finder must report each at least once.
  const hostile: Readonly<Record<string, string>> = {
    "a plain off": `export const A = { parameters: { a11y: { test: "off" } } };`,
    "todo": `export const A = { parameters: { a11y: { test: "todo" } } };`,
    "reordered keys": `export const A = { parameters: { a11y: { element: "#x", test: "off" } } };`,
    "a quoted key": `export const A = { parameters: { "a11y": { test: "off" } } };`,
    "a single quoted key": `export const A = { parameters: { 'a11y': { test: 'off' } } };`,
    "a template literal key": "export const A = { parameters: { [`a11y`]: { test: `off` } } };",
    "a constant": `export const A = { parameters: { a11y: NO_AXE } };`,
    "a spread of a constant": `export const A = { parameters: { ...OFF_PARAMETERS, a11y } };`,
    "the old disable form": `export const A = { parameters: { a11y: { disable: true } } };`,
    "narrowed rules": `export const A = { parameters: { a11y: { config: { rules: [] } } } };`,
    "the test left out": `export const A = { parameters: { a11y: {} } };`,
    "more than the test":
      `export const A = { parameters: { a11y: { test: "error", element: "#x" } } };`,
    "a manual global": `export const A = { globals: { a11y: { manual: true } } };`,
    "a tag shaped name": `export const A = { tags: ["!a11y-test"] };`,
    "a constant defined in a harness": `export const NO_AXE = { a11y: { test: "off" } };`,
    "upper case": `export const A = { parameters: { A11Y: { test: "off" } } };`,
    "a block comment opened inside a string":
      `const x = "/*"; export const A = { parameters: { a11y: { test: "off" } } }; const y = "*/";`,
    "a regular expression before it":
      `const q = /["'\`]/; export const A = { parameters: { a11y: { test: "off" } } };`,
    "split over lines":
      `export const A = {\n  parameters: {\n    a11y: {\n      test:\n        "off",\n    },\n  },\n};`,
  };
  for (const [name, source] of Object.entries(hostile)) {
    assertEquals(axeSwitchesIn(source).length >= 1, true, `${name} is found`);
  }
});

Deno.test("the one allowed form and honest code are not reported", () => {
  const fine: readonly string[] = [
    `export const A = { parameters: { a11y: { test: "error" } } };`,
    `export const A = { parameters: { 'a11y': { test: 'error', } } };`,
    `export const A = { parameters: { a11y: {\n  test: "error",\n} } };`,
    `export const A = { play: () => 1 };`,
    `// a11y: { test: "off" } is how a story would turn it off\nexport const A = {};`,
    `/* a11y: { test: "off" }\n spread over lines */ export const A = {};`,
    `/** The a11y addon runs here. */ export const A = {};`,
    `const share = a / b; export const A = { play: () => share / 2 };`,
  ];
  for (const source of fine) assertEquals(axeSwitchesIn(source), [], source);
});

Deno.test("a comment is blanked and keeps its lines", () => {
  const source = `a // a11y\nb /* a11y\n */ c`;
  const code = blankComments(source);
  assertEquals(code.length, source.length);
  assertEquals(code.split("\n").length, 3);
  assert(!code.includes("a11y"));
  assert(blankComments(`"//a11y"`).includes("a11y"), "a string that looks like a comment stays");
});

Deno.test("the story a switch sits in is named, and one above the first is the file's", () => {
  const source = `const meta = { parameters: { a11y: { test: "off" } } };\n` +
    `export const First = {};\nexport const Second = { parameters: { a11y: { test: "off" } } };`;
  assertEquals(axeSwitchesIn(source).map((one) => one.story), ["(file)", "Second"]);
});

Deno.test("an unknown tag on a story is found, and the tags this repository uses are not", () => {
  assertEquals(strangeTagsIn(`export const A = { tags: ["pixel-ratios"] };`), []);
  assertEquals(
    strangeTagsIn(`export const A = { tags: ["pixel-ratios", "unsteady-picture"] };`),
    [],
  );
  assertEquals(strangeTagsIn(`export const A = { tags: [] };`), []);
  for (
    const tags of [`["!test"]`, `["!a11y-test"]`, `["skip-test"]`, `OTHER_TAGS`, "[`no-test`]"]
  ) {
    assertEquals(strangeTagsIn(`export const A = { tags: ${tags} };`).length, 1, tags);
  }
  assertEquals(strangeTagsIn(`// tags: ["!test"]\nexport const A = {};`), []);
});

Deno.test("the preview keeps axe on as an error, once", async () => {
  const preview = await Deno.readTextFile(join(ROOT, "storybook/configuration/preview.tsx"));
  assert(/a11y:\s*\{\s*test:\s*"error"\s*\}/.test(preview), "the preview keeps axe on as an error");
  assertEquals(axeSwitchesIn(preview), [], "and has no other a11y token");
});

Deno.test("each listed story has a real reason, and the reasons differ", () => {
  const reasons = Object.values(ALLOWED);
  for (const [story, reason] of Object.entries(ALLOWED)) {
    assert(reason.split(/\s+/).length >= 15, `${story} gives its reason in words`);
    assert(!EMPTY_REASON.test(reason), `${story} gives a reason, not a placeholder`);
    assert(reason.endsWith("."), `${story} writes a sentence`);
  }
  assertEquals(new Set(reasons).size, reasons.length, "no two stories share one reason");
});

Deno.test("no story turns axe off or narrows it unless it is listed by name", async () => {
  assertEquals(
    await everythingFound(),
    Object.keys(ALLOWED).sort(),
    "a story turned axe off, or switched on one that was listed, or a tag or a shared constant changed it",
  );
});
