import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MADE_PARTS, Nui } from "../../packages/ui/kit.ts";
import {
  madePartFiles,
  madePartStoryProblems,
  madePartTestProblems,
} from "../scripts/madePartStories.ts";

/**
 * The text of a repository file, by its path from the repository's folder, or nothing when it is
 * not there.
 */
async function repositoryText(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(new URL(`../../${path}`, import.meta.url));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

/**
 * The stories file of a part called `Bare`, whose two stories hold `states` and `keyboard`.
 */
function bareStories(states: string, keyboard: string): string {
  return [
    'const meta = {\n  title: "Kit/Bare",\n  render: () => <Nui.Bare />,\n};',
    "export default meta;",
    `export const States = {\n${states}\n};`,
    `export const Keyboard = {\n${keyboard}\n};`,
  ].join("\n\n");
}

const STATES = '  play: async () => {\n    expectTrue(true, "open");\n  },';
const KEYBOARD = '  play: async () => {\n    press("Escape");\n    expectTrue(true, "shut");\n  },';
const FILE = "packages/ui/stories/bare.stories.tsx";

Deno.test("A builder needs a part Nui does not have", async () => {
  // Given no Nui part does the job, when the builder adds one to the UI package.
  const names = Object.keys(MADE_PARTS);
  assert(names.includes("DockedPanel"));
  const kit = await repositoryText("packages/ui/src/kit/index.d.ts");
  assertFalse(kit?.includes("function DockedPanel") ?? true);
  // Then the app and every plugin can use it as they use any other Nui part: off the one name.
  for (const name of names) assertEquals(typeof Reflect.get(Nui, name), typeof Nui.Button, name);
  for (
    const user of [
      "packages/plugin-comments/src/commentsPanel.tsx",
      "packages/plugin-frames/src/framesPanel.tsx",
      "packages/plugin-layers/src/layersPanel.tsx",
    ]
  ) {
    const source = await repositoryText(user) ?? "";
    assert(source.includes("<Nui.DockedPanel"), user);
    assert(source.includes('from "@notorious/ui/kit"'), user);
  }
  // And it has its states, its keyboard, both themes and a story before anyone uses it. The stories
  // named here are run in light and in dark by `deno task storybook:test`.
  const problems: string[] = [];
  for (const name of names) {
    const files = madePartFiles(name);
    problems.push(...madePartStoryProblems(name, await repositoryText(files.stories)));
    problems.push(...madePartTestProblems(name, await repositoryText(files.tests)));
  }
  assertEquals(problems, []);
});

Deno.test("made part stories: a part with a played States and Keyboard story lacks nothing", () => {
  assertEquals(madePartStoryProblems("Bare", bareStories(STATES, KEYBOARD)), []);
});

Deno.test("made part stories: a part with no stories file is named with the file to add", () => {
  assertEquals(madePartStoryProblems("Bare", undefined), [
    `Bare has no stories: add ${FILE}`,
  ]);
});

Deno.test("made part stories: a title and a comment are not stories", () => {
  const source = 'const meta = { title: "Kit/Bare" };\n// <Nui.Bare /> States Keyboard play:\n';
  const problems = madePartStoryProblems("Bare", source);
  assertEquals(problems.length, 3, problems.join("\n"));
  assertEquals(problems[0], `${FILE} never draws <Nui.Bare>`);
});

Deno.test("made part stories: a story that is hollow, skipped or in one theme does not count", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["  args: {},", KEYBOARD],
    ["  play: async () => {},", KEYBOARD],
    ['  play: async () => {\n    // expectTrue(true, "open");\n  },', KEYBOARD],
    [`  tags: ["!test"],\n${STATES}`, KEYBOARD],
    [`  globals: { theme: "dark" },\n${STATES}`, KEYBOARD],
    [STATES, STATES],
  ];
  for (const [states, keyboard] of cases) {
    const problems = madePartStoryProblems("Bare", bareStories(states, keyboard));
    assertEquals(problems.length, 1, `${states}\n${keyboard}\n${problems.join("\n")}`);
  }
});

Deno.test("made part stories: another part whose name starts the same is not this one", () => {
  const source = bareStories(STATES, KEYBOARD).replace("<Nui.Bare />", "<Nui.BareRow />");
  assertEquals(madePartStoryProblems("Bare", source), [`${FILE} never draws <Nui.Bare>`]);
});

Deno.test("made part tests: the file is there, imports the part and holds a test", () => {
  const tests = "packages/ui/tests/bare.test.tsx";
  const good = 'import { Bare } from "../src/parts/bare.tsx";\nDeno.test("draws", () => {});\n';
  assertEquals(madePartTestProblems("Bare", good), []);
  assertEquals(madePartTestProblems("Bare", undefined), [`Bare has no unit tests: add ${tests}`]);
  assertEquals(madePartTestProblems("Bare", good.replace("Deno.test", "// Deno.test")), [
    `${tests} holds no test`,
  ]);
  assertEquals(madePartTestProblems("Bare", good.replace("import", "// import")), [
    `${tests} never imports ../src/parts/bare.tsx`,
  ]);
});

Deno.test("made part stories: hostile names and text are problems, never a throw or a pass", () => {
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assert(madePartStoryProblems(word, "").length > 0, word);
    assert(madePartStoryProblems("Bare", word).length > 0, word);
    assert(madePartTestProblems("Bare", word).length > 0, word);
  }
});
