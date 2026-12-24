/**
 * @module
 * The part of the affected-stories mode that reads a repository (ADR-0632): what changed since a
 * base, the context a tree gives, the answer, and how a run narrows to it. Each test builds a small
 * git repository in a temporary folder. Hostile: a base that does not exist, no git repository, a
 * story file the build does not list, a baseline for a story the build does not list, a
 * `deno.json` whose Storybook tasks changed, a changed file the stories do not load.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import {
  affectedSince,
  changesSince,
  describeAffected,
  knownDifferenceNames,
  loadContext,
  readableByBuild,
  storyFilesOf,
  styleSheetTest,
  unreadFieldsTest,
} from "../scripts/affectedRun.ts";
import { type Affected, affectedStoryIds } from "../scripts/affectedStories.ts";
import { narrowedByAnswer, nothingToCompare } from "../scripts/screenshots.ts";
import { narrowedByAnswer as narrowedPlays } from "../scripts/interactionTests.ts";
import { commitsAsked } from "../scripts/affectedReplay.ts";
import { runOptions } from "../scripts/screenshotFiles.ts";
import { parseRunArguments } from "../scripts/interactionTests.ts";

import { removeWithRetry } from "#test-kit";
/**
 * Runs git in a folder and answers its output.
 */
async function git(folder: string, ...args: string[]): Promise<string> {
  const output = await new Deno.Command("git", {
    args,
    cwd: folder,
    stdout: "piped",
    stderr: "piped",
  }).output();
  assert(output.success, new TextDecoder().decode(output.stderr));
  return new TextDecoder().decode(output.stdout);
}

/**
 * Writes files (with their folders) under a folder.
 */
async function write(folder: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const full = `${folder}/${path}`;
    await Deno.mkdir(full.slice(0, full.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(full, text);
  }
}

const STORY = 'import { value } from "../src/shared.ts";\nexport default { title: "A" };\n';
const FILES: Record<string, string> = {
  "packages/app/stories/a.stories.tsx": STORY,
  "packages/app/stories/b.stories.tsx": 'export default { title: "B" };\n',
  "packages/app/src/shared.ts": "export const value = 1;\n",
  "packages/app/src/lonely.ts": "export const lonely = 1;\n",
  "docs/page.md": "# page\n",
  "deno.json": JSON.stringify({ tasks: { lint: "deno lint", "storybook:build": "build" } }),
  "storybook/knownDifferences.json": JSON.stringify({
    seeding: false,
    pictures: { "a--one.light.png": 10, "a--one.dark.png": 20 },
  }),
};

/**
 * Makes a repository with `files` committed, runs `body` with its folder and its root URL, and
 * removes it.
 */
async function withRepository(
  files: Record<string, string>,
  body: (folder: string, root: URL, base: string) => Promise<void>,
): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "affectedRun" });
  try {
    await git(folder, "init", "-q");
    await git(folder, "config", "user.email", "test@example.invalid");
    await git(folder, "config", "user.name", "test");
    await git(folder, "config", "commit.gpgsign", "false");
    await write(folder, files);
    await git(folder, "add", "-A");
    await git(folder, "commit", "-q", "-m", "base");
    const base = (await git(folder, "rev-parse", "HEAD")).trim();
    const root = new URL(`file:///${folder.replaceAll("\\", "/")}/`);
    await body(folder, root, base);
  } finally {
    await removeWithRetry(folder);
  }
}

const index = {
  entries: {
    "a--one": { id: "a--one", type: "story", importPath: "../packages/app/stories/a.stories.tsx" },
    "b--one": { id: "b--one", type: "story", importPath: "../packages/app/stories/b.stories.tsx" },
  },
};

Deno.test("affected run: changesSince lists a changed, a new, a deleted and a renamed file", async () => {
  await withRepository(FILES, async (folder, root, base) => {
    await Deno.writeTextFile(`${folder}/docs/page.md`, "# changed\n");
    await Deno.remove(`${folder}/packages/app/src/lonely.ts`);
    await git(
      folder,
      "mv",
      "packages/app/stories/b.stories.tsx",
      "packages/app/stories/c.stories.tsx",
    );
    await write(folder, { "docs/new.md": "new\n" });
    const changes = await changesSince(root, base);
    const byPath = new Map(changes.map((change) => [change.path, change.status]));
    assertEquals(byPath.get("docs/page.md"), "modified");
    assertEquals(byPath.get("packages/app/src/lonely.ts"), "deleted");
    assertEquals(byPath.get("packages/app/stories/c.stories.tsx"), "added");
    assertEquals(byPath.get("packages/app/stories/b.stories.tsx"), "deleted");
    assertEquals(byPath.get("docs/new.md"), "added");
  });
});

Deno.test("affected run: a base git does not know is refused, and the answer is every story", async () => {
  await withRepository(FILES, async (_folder, root) => {
    await assertRejects(
      () => changesSince(root, "no-such-revision"),
      InvalidOperationError,
    );
    const answer = await affectedSince(root, "no-such-revision");
    assertEquals(answer.mode, "full");
    assert(answer.mode === "full" && answer.reason.startsWith("the change could not be read"));
    // No base named and no origin/develop here: the same answer, never a pass.
    const unnamed = await affectedSince(root);
    assertEquals(unnamed.mode, "full");
  });
});

Deno.test("affected run: a folder that is no git repository gives every story", async () => {
  const folder = await Deno.makeTempDir({ prefix: "affectedNoGit" });
  try {
    const answer = await affectedSince(new URL(`file:///${folder.replaceAll("\\", "/")}/`), "HEAD");
    assertEquals(answer.mode, "full");
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("affected run: the answer follows the story graph", async () => {
  await withRepository(FILES, async (folder, root, base) => {
    assertEquals((await affectedSince(root, base)).mode, "stories");
    // A document and a file no story loads touch no story.
    await Deno.writeTextFile(`${folder}/docs/page.md`, "# changed\n");
    await Deno.writeTextFile(`${folder}/packages/app/src/lonely.ts`, "export const lonely = 2;\n");
    const none = await affectedSince(root, base);
    assert(none.mode === "stories");
    assertEquals(none.storyFiles, []);
    // A helper a story loads names that story file and not the other.
    await Deno.writeTextFile(`${folder}/packages/app/src/shared.ts`, "export const value = 2;\n");
    const some = await affectedSince(root, base);
    assert(some.mode === "stories");
    assertEquals(some.storyFiles, ["packages/app/stories/a.stories.tsx"]);
    // A story file that imports something that resolves to no file: the graph is in doubt.
    await Deno.writeTextFile(
      `${folder}/packages/app/stories/b.stories.tsx`,
      'import "@notorious/nothing";\nexport default { title: "B" };\n',
    );
    const doubt = await affectedSince(root, base);
    assertEquals(doubt.mode, "full");
  });
});

Deno.test("affected run: a story file added or removed is read from the tree, not from git's index alone", async () => {
  await withRepository(FILES, async (folder, root) => {
    await write(folder, { "packages/app/stories/new.stories.tsx": "export default {};\n" });
    const files = await storyFilesOf(root);
    assert(files.includes("packages/app/stories/new.stories.tsx"));
    assert(!files.includes("docs/page.md"));
  });
});

Deno.test("affected run: the style sheet test sees a class no other file holds", async () => {
  const files = {
    ...FILES,
    "packages/ui/src/one.ts": 'export const one = "flex bg-red-500 p-2";\n',
    "packages/ui/src/two.ts": 'export const two = "bg-red-500";\n',
  };
  await withRepository(files, async (folder, root, base) => {
    // Removes a class the other file still holds: the sheet does not change.
    await Deno.writeTextFile(
      `${folder}/packages/ui/src/one.ts`,
      'export const one = "flex p-2";\n',
    );
    const shared = await styleSheetTest(root, base, await changesSince(root, base));
    assertEquals(shared("packages/ui/src/one.ts"), false);
    // Adds a class no file holds: it may.
    await Deno.writeTextFile(
      `${folder}/packages/ui/src/one.ts`,
      'export const one = "flex p-2 text-lg/7";\n',
    );
    const added = await styleSheetTest(root, base, await changesSince(root, base));
    assertEquals(added("packages/ui/src/one.ts"), true);
    // A path the test was not built for is answered as a possible change.
    assertEquals(added("packages/ui/src/unknown.ts"), true);
  });
});

Deno.test("affected run: only a deno.json change the build cannot read is skipped", async () => {
  await withRepository(FILES, async (folder, root, base) => {
    const edit = async (tasks: Record<string, string>) => {
      await Deno.writeTextFile(`${folder}/deno.json`, JSON.stringify({ tasks }));
      return await unreadFieldsTest(root, base, await changesSince(root, base));
    };
    // A task that is not Storybook's: not read by the build.
    assertEquals(
      (await edit({ lint: "deno lint --quiet", "storybook:build": "build" }))("deno.json"),
      true,
    );
    // A Storybook task shapes the build: it is read.
    assertEquals(
      (await edit({ lint: "deno lint", "storybook:build": "build --flag" }))("deno.json"),
      false,
    );
    assertEquals((await edit({ lint: "deno lint" }))("deno.json"), false);
    // Not JSON: never skipped.
    await Deno.writeTextFile(`${folder}/deno.json`, "{ not json");
    const broken = await unreadFieldsTest(root, base, await changesSince(root, base));
    assertEquals(broken("deno.json"), false);
  });
});

Deno.test("affected run: readableByBuild keeps every field and only the Storybook tasks", () => {
  assertEquals(readableByBuild("[1]"), undefined);
  assertEquals(readableByBuild("null"), undefined);
  assertEquals(readableByBuild("{"), undefined);
  const before = readableByBuild('{"imports":{"a":"b"},"tasks":{"x":"1","storybook:y":"2"}}');
  assertEquals(
    before,
    readableByBuild('{"imports":{"a":"b"},"tasks":{"x":"changed","storybook:y":"2"}}'),
  );
  assert(before !== readableByBuild('{"imports":{"a":"c"},"tasks":{"x":"1","storybook:y":"2"}}'));
  assert(before !== readableByBuild('{"imports":{"a":"b"},"tasks":{"x":"1","storybook:y":"3"}}'));
  // A prototype name as a task is just a name.
  assert(readableByBuild('{"tasks":{"__proto__":"x"}}') !== undefined);
});

Deno.test("affected run: known differences name the pictures whose entry changed", async () => {
  await withRepository(FILES, async (folder, root, base) => {
    assertEquals(await knownDifferenceNames(root, base), []);
    await Deno.writeTextFile(
      `${folder}/storybook/knownDifferences.json`,
      JSON.stringify({ seeding: false, pictures: { "a--one.light.png": 5 } }),
    );
    assertEquals(await knownDifferenceNames(root, base), ["a--one.dark.png", "a--one.light.png"]);
    // The seeding switch moving, or a list that is not valid, cannot be named: every story.
    await Deno.writeTextFile(
      `${folder}/storybook/knownDifferences.json`,
      JSON.stringify({ seeding: true, pictures: {} }),
    );
    assertEquals(await knownDifferenceNames(root, base), undefined);
  });
});

Deno.test("affected run: loadContext reads the story files and the graph of the tree", async () => {
  await withRepository(FILES, async (_folder, root, base) => {
    const context = await loadContext(root, base, []);
    assertEquals(context.storyFiles, [
      "packages/app/stories/a.stories.tsx",
      "packages/app/stories/b.stories.tsx",
    ]);
    assertEquals(context.graph.dependencies.get("packages/app/stories/a.stories.tsx"), [
      "packages/app/src/shared.ts",
    ]);
    assertEquals(context.styleSheetMayChange("packages/ui/src/x.ts"), false);
  });
});

Deno.test("affected run: a story file the build does not list, or a baseline for a missing story, is every story", () => {
  const stories = (
    storyFiles: string[],
    pictureStoryIds: string[] = [],
  ): Extract<Affected, { mode: "stories" }> => ({
    mode: "stories",
    storyFiles,
    pictureStoryIds,
    lines: [],
  });
  const named = ["a--one", "b--one"];
  // Listed: only its stories.
  assertEquals(
    narrowedByAnswer(index, named, stories(["packages/app/stories/a.stories.tsx"])).ids,
    ["a--one"],
  );
  assertEquals(narrowedByAnswer(index, named, stories([], ["b--one"])).ids, ["b--one"]);
  // An empty change compares nothing, by design.
  assertEquals(narrowedByAnswer(index, named, stories([])).ids, []);
  // A changed story file the build has no story for (an old build, a new file): every story, and why.
  const unmapped = narrowedByAnswer(
    index,
    named,
    stories(["packages/app/stories/new.stories.tsx"]),
  );
  assertEquals(unmapped.ids, named);
  assert(unmapped.lines[0]?.includes("no story in the build"));
  // A baseline naming a story the build lacks: every story.
  assertEquals(narrowedByAnswer(index, named, stories([], ["gone--one"])).ids, named);
  // Mixed: one mapped and one not is still every story.
  assertEquals(
    narrowedByAnswer(
      index,
      named,
      stories(["packages/app/stories/a.stories.tsx", "packages/app/stories/x.stories.tsx"]),
    ).ids,
    named,
  );
  // Hostile indexes: not an object, no entries, entries of the wrong shape.
  for (const broken of [null, 7, "x", {}, { entries: 5 }, { entries: { a: null, b: 3 } }]) {
    assertEquals(
      narrowedByAnswer(broken, named, stories(["packages/app/stories/a.stories.tsx"])).ids,
      named,
    );
  }
  assert("reason" in affectedStoryIds({}, stories(["packages/app/stories/a.stories.tsx"])));
  // Prototype names as ids are not listed stories.
  assert("reason" in affectedStoryIds(index, stories([], ["__proto__"])));
  // A full answer stays full.
  assertEquals(narrowedByAnswer(index, named, { mode: "full", reason: "x" }).ids, named);
});

Deno.test("affected run: the story tests run the files an answer names, and none when it names none", () => {
  const options = { ...parseRunArguments(["--affected"]) };
  const stories: Affected = {
    mode: "stories",
    storyFiles: ["packages/app/stories/a.stories.tsx", "packages/ui/stories/k.stories.tsx"],
    pictureStoryIds: [],
    lines: [],
  };
  assertEquals(
    narrowedPlays(options, stories).options?.filters,
    stories.mode === "stories" ? stories.storyFiles : [],
  );
  assertEquals(narrowedPlays({ ...options, filters: ["packages/ui"] }, stories).options?.filters, [
    "packages/ui/stories/k.stories.tsx",
  ]);
  // A filter that matches none of the files, or an empty change: nothing to run.
  assertEquals(narrowedPlays({ ...options, filters: ["nothing"] }, stories).options, undefined);
  assertEquals(
    narrowedPlays(options, {
      mode: "stories",
      storyFiles: [],
      pictureStoryIds: ["a--one"],
      lines: [],
    }).options,
    undefined,
  );
  // A change that cannot be traced runs what the filters name.
  assertEquals(narrowedPlays(options, { mode: "full", reason: "x" }).options, options);
});

Deno.test("affected run: describing an answer says the reason, and nothing to compare passes only for --affected", () => {
  assertEquals(describeAffected({ mode: "full", reason: "the reason" }), [
    "affected: all stories (the reason)",
  ]);
  const compare = runOptions(["--affected"]);
  assert(typeof compare !== "string");
  const result = nothingToCompare(compare, 3);
  assertEquals(result.reports, []);
  // The same with no story left by the filters is a refusal, as without --affected.
  assertThrows(() => nothingToCompare(compare, 0), NotFoundError);
  const plain = runOptions([]);
  assert(typeof plain !== "string");
  assertThrows(() => nothingToCompare(plain, 3), NotFoundError);
});

Deno.test("affected replay: the number of commits is read from the command line and kept in range", () => {
  assertEquals(commitsAsked([]), 60);
  assertEquals(commitsAsked(["--commits=10"]), 10);
  assertEquals(commitsAsked(["--commits=0"]), 1);
  assertEquals(commitsAsked(["--commits=100000"]), 500);
  // Not a number, a fraction, or a flag in the place of one: the default.
  assertEquals(commitsAsked(["--commits=abc"]), 60);
  assertEquals(commitsAsked(["--commits=2.5"]), 60);
  assertEquals(commitsAsked(["--commits="]), 60);
  assertEquals(commitsAsked(["--commits=--output=x"]), 60);
});
