import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { PATH_ESCAPES, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  type BaselineInputs,
  baselineProblems,
  combineTags,
  FORCED_COLORS_PICTURE_TAG,
  isStoryFile,
  readBaselineCoverage,
  sanitizeIdPart,
  storiesOfFile,
  storyFiles,
  storyIdOf,
  storyNameFromExport,
  type StoryPictures,
  tagsIn,
  UNSTEADY_PICTURE_TAG,
} from "../scripts/baselineCoverage.ts";
import { FORCED_COLORS_TAG, UNSTEADY_TAG } from "../scripts/screenshots.ts";

/**
 * The repository's root, as a path.
 */
const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * A story file as the stories are written: a meta with a title, two stories, one of them tagged.
 */
const SOURCE = `import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "App/Screens",
  component: Screen,
} satisfies Meta<typeof Screen>;

export default meta;

/**
 * The home screen.
 */
export const Home: StoryObj<typeof meta> = {
  args: { tags: ["not-a-story-tag"] },
};

/**
 * Renaming a frame.
 */
export const RenameWithF2: StoryObj<typeof meta> = {
  // Its last picture depends on how fast the machine draws (#1413).
  tags: ["unsteady-picture"],
  play: rename,
};
`;

/**
 * One story's facts, steady and not forced unless told otherwise.
 */
function story(id: string, fields: Partial<StoryPictures> = {}): StoryPictures {
  return {
    reference: `packages/app/stories/screens.stories.tsx#${id}`,
    id,
    unsteady: false,
    forced: false,
    ...fields,
  };
}

/**
 * What the check reads, with no files unreadable unless told otherwise.
 */
function inputs(stories: StoryPictures[], baselines: string[]): BaselineInputs {
  return { stories, unreadable: [], baselines };
}

Deno.test("screenshot baselines: every story keeps a baseline in both themes or is tagged unsteady-picture", async () => {
  const read = await readBaselineCoverage(ROOT);
  // About a thousand stories in some 180 files; far fewer means the sources were not read.
  assert(
    read.stories.length >= 1_000,
    `only ${read.stories.length} stories read`,
  );
  assert(
    read.baselines.length >= 2_000,
    `only ${read.baselines.length} baselines read`,
  );
  const ids = new Set(read.stories.map((each) => each.id));
  for (
    const id of [
      "app-screens--first-run",
      "kit-parts--button",
      "tokens-board-palette--palette",
    ]
  ) {
    assert(ids.has(id), `${id} was not read`);
  }
  assertEquals(
    baselineProblems(read),
    [],
    "give each story its baselines with `deno task storybook:screenshots <id> --update`, or tag " +
      "it unsteady-picture with the reason (#1413)",
  );
});

Deno.test("screenshot baselines: the tags are the ones the screenshot script reads", () => {
  assertEquals(UNSTEADY_PICTURE_TAG, UNSTEADY_TAG);
  assertEquals(FORCED_COLORS_PICTURE_TAG, FORCED_COLORS_TAG);
});

Deno.test("screenshot baselines: story names are split as Storybook splits them", () => {
  assertEquals(storyNameFromExport("FoldAFlow"), "Fold A Flow");
  assertEquals(storyNameFromExport("RenameWithF2"), "Rename With F 2");
  assertEquals(storyNameFromExport("GridDotsAt100"), "Grid Dots At 100");
  assertEquals(storyNameFromExport("HTMLExport"), "HTML Export");
  assertEquals(
    storyNameFromExport("snake_case-and.dots"),
    "Snake Case And Dots",
  );
  assertEquals(storyNameFromExport(""), "");
});

Deno.test("screenshot baselines: ids match the ones the build gives", () => {
  // Each pair is from a build's index.json.
  assertEquals(
    storyIdOf("Blocks/Frame", "RenameWithF2"),
    "blocks-frame--rename-with-f-2",
  );
  assertEquals(
    storyIdOf("Board/Chrome", "GridDotsAt100"),
    "board-chrome--grid-dots-at-100",
  );
  assertEquals(
    storyIdOf("Board/Ask an agent", "SendsAQuestion"),
    "board-ask-an-agent--sends-a-question",
  );
  assertEquals(
    storyIdOf("Board/ContextToolbar/Placement", "AfterAZoom"),
    "board-contexttoolbar-placement--after-a-zoom",
  );
  assertEquals(
    storyIdOf("Board/Chrome", "FollowsACollaboratorsView"),
    "board-chrome--follows-a-collaborators-view",
  );
});

Deno.test("screenshot baselines: punctuation, quotes and look-alike dashes become one hyphen", () => {
  assertEquals(
    sanitizeIdPart("  Board / Ask: an agent's (view)  "),
    "board-ask-an-agent-s-view",
  );
  assertEquals(sanitizeIdPart("A\u2014B\u2013C\u2019D\u00bfE"), "a-b-c-d-e");
  assertEquals(sanitizeIdPart("---"), "");
  assertEquals(sanitizeIdPart(""), "");
});

Deno.test("screenshot baselines: no id for an empty, punctuation-only, overlong or non-ASCII name", () => {
  assertEquals(storyIdOf("", "Home"), undefined);
  assertEquals(storyIdOf("App", ""), undefined);
  assertEquals(storyIdOf("///", "Home"), undefined);
  assertEquals(storyIdOf("App", "x".repeat(201)), undefined);
  assertEquals(storyIdOf("x".repeat(201), "Home"), undefined);
  // A Cyrillic letter a reader takes for a Latin one gives an id no picture can be named by.
  assertEquals(storyIdOf("Аpp", "Home"), undefined);
  for (const text of TEXT_EDGES) {
    const id = storyIdOf(text, "Home");
    assert(
      id === undefined || /^[a-z0-9-]+$/.test(id),
      `${JSON.stringify(text)} gave ${id}`,
    );
  }
});

Deno.test("screenshot baselines: prototype and path-shaped names give plain ids or none", () => {
  for (const word of PROTOTYPE_WORDS) {
    const id = storyIdOf("App", word);
    assert(
      id === undefined || /^app--[a-z0-9-]+$/.test(id),
      `${word} gave ${id}`,
    );
  }
  for (const escape of PATH_ESCAPES) {
    const id = storyIdOf(escape, "Home");
    assert(id === undefined || !/[./\\]/.test(id), `${escape} gave ${id}`);
  }
});

Deno.test("screenshot baselines: only top-level tags are read, a later !tag taking one away", () => {
  assertEquals(tagsIn(`{\n  tags: ["a", 'b'],\n}`), ["a", "b"]);
  assertEquals(tagsIn(`{\n  args: { tags: ["nested"] },\n}`), []);
  assertEquals(tagsIn(`{\n    tags: ["deeper"],\n}`), []);
  assertEquals(tagsIn(`{\n  tags: [],\n}`), []);
  assertEquals(tagsIn(""), []);
  assertEquals([
    ...combineTags(["unsteady-picture"], ["!unsteady-picture", "x"]),
  ], ["x"]);
  assertEquals([...combineTags(["!absent"], [])], []);
});

Deno.test("screenshot baselines: a story file gives each export's id and its picture tags", () => {
  const read = storiesOfFile(
    "packages/app/stories/screens.stories.tsx",
    SOURCE,
  );
  assertEquals(read, [
    {
      reference: "packages/app/stories/screens.stories.tsx#Home",
      id: "app-screens--home",
      unsteady: false,
      forced: false,
    },
    {
      reference: "packages/app/stories/screens.stories.tsx#RenameWithF2",
      id: "app-screens--rename-with-f-2",
      unsteady: true,
      forced: false,
    },
  ]);
});

Deno.test("screenshot baselines: the file's tags reach its stories, and a meta id wins over the title", () => {
  const source = SOURCE.replace(
    `  component: Screen,`,
    `  id: "screens-by-id",\n  tags: ["forced-colors", "unsteady-picture"],`,
  ).replace(`  tags: ["unsteady-picture"],`, `  tags: ["!unsteady-picture"],`);
  const read = storiesOfFile("file.stories.tsx", source);
  assert(Array.isArray(read));
  assertEquals(read.map((each) => [each.id, each.unsteady, each.forced]), [
    ["screens-by-id--home", true, true],
    ["screens-by-id--rename-with-f-2", false, true],
  ]);
});

Deno.test("screenshot baselines: a file with no titled meta, or an export no id names, is refused by name", () => {
  // A file with stories but no meta cannot say their ids.
  assertEquals(
    storiesOfFile(
      "packages/app/stories/a.stories.tsx",
      "export const Home = {};",
    ),
    `packages/app/stories/a.stories.tsx has no "const meta" with a title`,
  );
  // An export name past the longest read gives no id, and the file is named with it.
  const overlong = SOURCE.replace(
    "export const Home",
    `export const ${"H".repeat(201)}`,
  );
  assertEquals(
    storiesOfFile("f.stories.tsx", overlong),
    `f.stories.tsx#${"H".repeat(201)} has no story id a picture can be named by`,
  );
  assertEquals(
    storiesOfFile(
      "f.stories.tsx",
      SOURCE.replace(/\nexport const [\s\S]*/, ""),
    ),
    [],
  );
});

Deno.test("screenshot baselines: a steady story with both baselines, and an unsteady one with none, pass", () => {
  assertEquals(
    baselineProblems(inputs(
      [story("app--home"), story("app--drag", { unsteady: true })],
      ["app--home.dark.png", "app--home.light.png", "notes.txt"],
    )),
    [],
  );
});

Deno.test("screenshot baselines: a missing theme, a missing forced picture and a kept unsteady one fail", () => {
  const problems = baselineProblems(inputs(
    [
      story("app--home"),
      story("board--contrast", { forced: true }),
      story("app--drag", { unsteady: true }),
    ],
    [
      "app--home.light.png",
      "board--contrast.dark.png",
      "board--contrast.light.png",
      "board--contrast.light.forced.png",
      "app--drag.light.png",
    ],
  ));
  // One problem each: the dark picture, the dark forced picture and the unsteady story's light one.
  assertEquals(problems.length, 3);
  assert(present(problems[0]).includes("has no baselines/app--home.dark.png"));
  assert(
    present(problems[1]).includes(
      "has no baselines/board--contrast.dark.forced.png",
    ),
  );
  assert(
    present(problems[2]).includes(
      "is tagged unsteady-picture but keeps baselines/app--drag.light.png",
    ),
  );
});

Deno.test("screenshot baselines: a baseline of no story, a misnamed PNG and a shared id fail", () => {
  const problems = baselineProblems({
    stories: [story("app--home"), {
      ...story("app--home"),
      reference: "other.stories.tsx#Home",
    }],
    unreadable: ['broken.stories.tsx has no "const meta" with a title'],
    baselines: [
      "app--gone.dark.png",
      "app--home.dark.png",
      "app--home.light.png",
      "App--Home.light.png",
    ],
  });
  assertEquals(problems, [
    'broken.stories.tsx has no "const meta" with a title',
    "other.stories.tsx#Home has the id app--home of packages/app/stories/screens.stories.tsx#app--home",
    "baselines/app--gone.dark.png belongs to no story; delete it",
    "baselines/App--Home.light.png is not named as a picture",
  ]);
});

Deno.test("screenshot baselines: story files are the camelCase *.stories.tsx files of each package", async () => {
  assert(isStoryFile("screens.stories.tsx"));
  assert(!isStoryFile("screens.stories.ts"));
  assert(!isStoryFile("Screens.stories.tsx"));
  assert(!isStoryFile("../screens.stories.tsx"));
  assert(!isStoryFile("screens.stories.tsx.bak"));
  const files = await storyFiles(ROOT);
  assert(files.length >= 150, `only ${files.length} story files`);
  assert(files.includes("packages/app/stories/screens.stories.tsx"));
  assert(
    files.every((file) =>
      /^packages\/[a-z][a-zA-Z-]*\/stories\/[a-z][a-zA-Z0-9]*\.stories\.tsx$/
        .test(file)
    ),
  );
});

Deno.test("screenshot baselines: a repository with no baselines folder names every picture missing", async () => {
  const root = await Deno.makeTempDir({ prefix: "baselines-" });
  try {
    await Deno.mkdir(join(root, "packages", "app", "stories"), {
      recursive: true,
    });
    await Deno.writeTextFile(
      join(root, "packages", "app", "stories", "screens.stories.tsx"),
      SOURCE,
    );
    const read = await readBaselineCoverage(root);
    assertEquals(read.baselines, []);
    const problems = baselineProblems(read);
    assertEquals(problems.length, 2);
    assert(problems.every((problem) => problem.includes("app-screens--home")));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
