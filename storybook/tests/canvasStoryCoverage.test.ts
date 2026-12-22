import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ValidationError } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";
import {
  auditRows,
  type CanvasCoverage,
  canvasModules,
  coverageFromJson,
  coverageProblems,
  interactionProblems,
  isCanvasModule,
  moduleProblems,
  readCanvasCoverage,
  storiesIn,
  type StoryFacts,
  storyProblem,
  storyReference,
} from "../scripts/canvasStoryCoverage.ts";

/**
 * The repository's root, as a path.
 */
const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * A story that plays in both themes.
 */
const PLAYS: StoryFacts = { plays: true, skipsTests: false, pinsTheme: false };

/**
 * A story file with one story that plays, `Drag`, as the check reads it.
 */
const BOARD_FILE = "packages/canvas/stories/board.stories.tsx";
const STORY_FILES = new Map([[BOARD_FILE, new Map([["Drag", PLAYS]])]]);

/**
 * A list with one part, one unseen module and one interaction, each named well.
 */
function coverage(fields: Partial<CanvasCoverage> = {}): CanvasCoverage {
  return {
    parts: [{ module: "farTiles.ts", part: "Far tiles", stories: [`${BOARD_FILE}#Drag`] }],
    unseen: [{ module: "camera.ts", why: "Numbers only" }],
    interactions: [{ section: "Pan", interaction: "Middle drag", stories: [`${BOARD_FILE}#Drag`] }],
    ...fields,
  };
}

Deno.test("canvas stories: every canvas part and audited interaction has a story that plays it", async () => {
  const inputs = await readCanvasCoverage(ROOT);
  // The canvas has about a hundred modules and the audit about 165 rows; far fewer means the
  // sources were not read.
  assert(inputs.modules.length >= 100, `only ${inputs.modules.length} modules read`);
  assert(inputs.rows.length >= 160, `only ${inputs.rows.length} audit rows read`);
  assert(inputs.modules.includes("farTiles.ts") && inputs.modules.includes("blocks/note.ts"));
  assertEquals(
    coverageProblems(inputs),
    [],
    "give each a story with a play function and name it in storybook/canvasCoverage.json (#1377)",
  );
});

Deno.test("canvas stories: a list naming every module, row and story well has no problem", () => {
  const rows = [{ section: "Pan", interaction: "Middle drag" }];
  const problems = coverageProblems({
    coverage: coverage(),
    rows,
    modules: ["camera.ts", "farTiles.ts"],
    storyFiles: STORY_FILES,
  });
  assertEquals(problems, []);
});

Deno.test("canvas stories: an empty list over an empty canvas and audit has no problem", () => {
  const empty = coverage({ parts: [], unseen: [], interactions: [] });
  assertEquals(
    coverageProblems({ coverage: empty, rows: [], modules: [], storyFiles: new Map() }),
    [],
  );
  assertEquals(auditRows(""), []);
  assertEquals([...storiesIn("")], []);
});

Deno.test("canvas stories: a module not listed, listed twice or gone is named", () => {
  const listed = coverage({
    unseen: [
      { module: "camera.ts", why: "Numbers only" },
      { module: "camera.ts", why: "Again" },
      { module: "gone.ts", why: "Removed" },
    ],
  });
  assertEquals(moduleProblems(listed, ["camera.ts", "farTiles.ts", "minimap.ts"]), [
    "packages/canvas/src/minimap.ts is neither a part with stories nor unseen",
    "packages/canvas/src/camera.ts is listed 2 times",
    "packages/canvas/src/gone.ts is not there",
  ]);
});

Deno.test("canvas stories: an audit row with no entry, a stale entry and a twice-listed one are named", () => {
  const rows = [
    { section: "Pan", interaction: "Middle drag" },
    { section: "Pan", interaction: "Right drag" },
  ];
  const listed = coverage({
    interactions: [
      { section: "Pan", interaction: "Middle drag", stories: [`${BOARD_FILE}#Drag`] },
      { section: "Pan", interaction: "Middle drag", stories: [`${BOARD_FILE}#Drag`] },
      { section: "Pan", interaction: "Left drag", stories: [`${BOARD_FILE}#Drag`] },
      // A section the audit has not: an interaction beyond it, kept like the rest.
      { section: "Styling", interaction: "Fill", stories: [`${BOARD_FILE}#Drag`] },
    ],
  });
  assertEquals(interactionProblems(listed, rows), [
    `the audit's "Right drag" (Pan) names no story`,
    `"Middle drag" (Pan) is listed twice`,
    `"Left drag" (Pan) is not in the audit`,
  ]);
});

Deno.test("canvas stories: a story that is missing, plays nothing or runs in one theme is named", () => {
  const files = new Map([[
    BOARD_FILE,
    new Map<string, StoryFacts>([
      ["Drag", PLAYS],
      ["Still", { plays: false, skipsTests: false, pinsTheme: false }],
      ["Skipped", { plays: true, skipsTests: true, pinsTheme: false }],
      ["Dark", { plays: true, skipsTests: false, pinsTheme: true }],
    ]),
  ]]);
  const problem = (story: string) => storyProblem(`${BOARD_FILE}#${story}`, files);
  assertEquals(problem("Drag"), undefined);
  assertEquals(problem("Still"), `${BOARD_FILE}#Still has no play function`);
  assertEquals(problem("Skipped"), `${BOARD_FILE}#Skipped is kept out of the tests`);
  assertEquals(problem("Dark"), `${BOARD_FILE}#Dark pins one theme`);
  assertEquals(problem("Missing"), `${BOARD_FILE} has no story Missing`);
  const other = "packages/app/stories/note.stories.tsx#Card";
  assertEquals(
    storyProblem(other, files),
    "packages/app/stories/note.stories.tsx is not a story file",
  );
  assertEquals(storyProblem("Drag", files), "Drag is not written as file#Export");
});

Deno.test("canvas stories: a story's own play, a helper's and the file's all count", () => {
  const source = [
    `const meta: StoryMeta<BoardStoryArgs> = {`,
    `  title: "Canvas/Board",`,
    `};`,
    ``,
    `export default meta;`,
    ``,
    `function perKind(id: string): Story<BoardStoryArgs> {`,
    `  return { play: async () => await check(id) };`,
    `}`,
    ``,
    `/**`,
    ` * Its own play.`,
    ` */`,
    `export const Own: Story<BoardStoryArgs> = {`,
    `  name: "Own",`,
    `  play: everyGesture,`,
    `};`,
    ``,
    `/**`,
    ` * A helper's.`,
    ` */`,
    `export const Spread: Story<BoardStoryArgs> = {`,
    `  ...perKind("kind-note"),`,
    `};`,
    ``,
    `/**`,
    ` * Made by the helper.`,
    ` */`,
    `export const Called: Story<BoardStoryArgs> = perKind("kind-sticky");`,
    ``,
    `/**`,
    ` * Made by a helper with no play.`,
    ` */`,
    `export const Plain: Story<BoardStoryArgs> = still("kind-frame");`,
    ``,
    `/**`,
    ` * None.`,
    ` */`,
    `export const Picture: Story<BoardStoryArgs> = {`,
    `  name: "Picture",`,
    `  args: { playful: true, display: "play" },`,
    `};`,
  ].join("\n");
  const stories = storiesIn(source);
  assertEquals([...stories.keys()], ["Own", "Spread", "Called", "Plain", "Picture"]);
  assertEquals(stories.get("Own")?.plays, true);
  assertEquals(stories.get("Spread")?.plays, true);
  assertEquals(stories.get("Called")?.plays, true);
  assertEquals(stories.get("Plain")?.plays, false);
  assertEquals(stories.get("Picture")?.plays, false);
  // A play on the file's meta plays every story in it.
  const withMeta = source.replace(`title: "Canvas/Board",`, `title: "Canvas/Board",\n  play,`);
  assertEquals(storiesIn(withMeta).get("Picture")?.plays, true);
});

Deno.test("canvas stories: a tag that skips the tests or a theme in the globals is read", () => {
  // One story kept out of the tests, one in the dark theme alone, one pinning only a language.
  const source = [
    `const meta = {`,
    `  title: "Canvas/Board",`,
    `};`,
    ``,
    `export const Skipped: Story<BoardStoryArgs> = {`,
    `  tags: ["unsteady-picture", "!test"],`,
    `  play: everyGesture,`,
    `};`,
    ``,
    `export const Dark: Story<BoardStoryArgs> = {`,
    `  globals: { language: "en", theme: "dark" },`,
    `  play: everyGesture,`,
    `};`,
    ``,
    `export const Language: Story<BoardStoryArgs> = {`,
    `  globals: { language: "ar-XB" },`,
    `  tags: ["pixel-ratios"],`,
    `  play: everyGesture,`,
    `};`,
  ].join("\n");
  const stories = storiesIn(source);
  assertEquals(stories.get("Skipped"), { plays: true, skipsTests: true, pinsTheme: false });
  assertEquals(stories.get("Dark"), { plays: true, skipsTests: false, pinsTheme: true });
  assertEquals(stories.get("Language"), PLAYS);
});

Deno.test("canvas stories: the audit's rows are read from its Interaction tables only", () => {
  // Two audit tables, a table of another kind between them, an escaped pipe and an empty cell.
  const markdown = [
    "# Canvas interactions",
    "## Pan",
    "",
    "| Interaction | the reference whiteboard | Gap |",
    "| --- | --- | --- |",
    "| Right drag | Pans | **Fix now** |",
    "| `H` and a drag \\| the hand | Pans | None |",
    "",
    "## Decisions",
    "",
    "| Decision | Why |",
    "| --- | --- |",
    "| Not a row | Read nothing |",
    "",
    "## Zoom",
    "| Interaction | the reference whiteboard |",
    "|---|---|",
    "| Ctrl and the wheel | Zooms |",
    "|  | An empty first cell |",
  ].join("\r\n");
  assertEquals(auditRows(markdown), [
    { section: "Pan", interaction: "Right drag" },
    { section: "Pan", interaction: "`H` and a drag \\" },
    { section: "Zoom", interaction: "Ctrl and the wheel" },
  ]);
});

Deno.test("canvas stories: a story reference names a story file and an export, nothing else", () => {
  assertEquals(storyReference("packages/canvas/stories/board.stories.tsx#SmallBoard"), {
    file: "packages/canvas/stories/board.stories.tsx",
    story: "SmallBoard",
  });
  for (
    const reference of [
      "packages/canvas/stories/board.stories.tsx",
      "packages/canvas/stories/board.stories.tsx#smallBoard",
      "packages/canvas/stories/board.stories.ts#SmallBoard",
      "packages/canvas/src/scene.ts#BoardScene",
      "storybook/harness/boardPlays.ts#Drag",
      "packages/canvas/stories/board.stories.tsx#Small Board",
      "packages/canvas/stories/board.stories.tsx#Sмall",
      "packages/canvas/stories/board.stories.tsx#Small#Board",
      " packages/canvas/stories/board.stories.tsx#Small",
    ]
  ) assertEquals(storyReference(reference), undefined, reference);
});

Deno.test("canvas stories: a path escaping the stories folders is never a story file", () => {
  for (const escape of PATH_ESCAPES) {
    assertEquals(storyReference(`${escape}#Story`), undefined, escape);
    assertEquals(storyReference(`packages/canvas/stories/${escape}#Story`), undefined, escape);
  }
  assertEquals(storyReference("packages/../../etc/stories/passwd.stories.tsx#Root"), undefined);
});

Deno.test("canvas stories: prototype names and hostile text are read as plain names", () => {
  for (const word of PROTOTYPE_WORDS) {
    // A prototype name is an export like any other, never a property the map inherits.
    const stories = storiesIn(`\nexport const ${word}: Story = {\n  play: go,\n};`);
    assertEquals(stories.has("toString") && word !== "toString", false, word);
    assertEquals(storyProblem(`${BOARD_FILE}#${word}`, STORY_FILES) === undefined, false, word);
  }
  for (const edge of TEXT_EDGES) {
    assertEquals(storiesIn(edge).size, 0);
    assertEquals(auditRows(edge).length <= 1, true);
  }
  const scripted = coverage({
    parts: [{
      module: "farTiles.ts",
      part: "<script>alert(1)</script>",
      stories: [`${BOARD_FILE}#Drag`],
    }],
  });
  assertEquals(moduleProblems(scripted, ["camera.ts", "farTiles.ts"]), []);
});

Deno.test("canvas stories: the list is read through its schema, and refused when it is not one", () => {
  const good = coverage();
  assertEquals(coverageFromJson(JSON.stringify(good)), good);
  assertThrows(() => coverageFromJson("{ not json"), FormatError);
  assertThrows(() => coverageFromJson("[]"), ValidationError);
  assertThrows(
    () => coverageFromJson(JSON.stringify({ ...good, parts: [{ module: "a.ts" }] })),
    ValidationError,
  );
  // A story that names no file, a module outside the canvas and an entry with no story.
  const broken = [
    { ...good, parts: [{ module: "farTiles.ts", part: "Far", stories: ["Drag"] }] },
    { ...good, unseen: [{ module: "../app/src/boardScreen.tsx", why: "Escapes" }] },
    { ...good, interactions: [{ section: "Pan", interaction: "Middle drag", stories: [] }] },
    {
      ...good,
      parts: [{ module: "farTiles.ts", part: "x".repeat(601), stories: [`${BOARD_FILE}#Drag`] }],
    },
  ];
  for (const value of broken) {
    assertThrows(() => coverageFromJson(JSON.stringify(value)), ValidationError);
  }
  // A prototype name as a field is refused, never read onto the list.
  assertThrows(
    () => coverageFromJson(`{"__proto__":{"parts":[]},"unseen":[],"interactions":[]}`),
    ValidationError,
  );
});

Deno.test("canvas stories: an oversized list or story file is read without a runaway", () => {
  const many = Array.from(
    { length: 1_001 },
    (_, index) => ({ module: `m${index}.ts`, why: "Numbers" }),
  );
  assertThrows(() => coverageFromJson(JSON.stringify(coverage({ unseen: many }))), ValidationError);
  const huge = `\nexport const Drag: Story = {\n  play: go,\n};`.repeat(20_000);
  assertEquals([...storiesIn(huge).keys()], ["Drag"]);
  const wide = `| Interaction |\n| --- |\n${"| Row |\n".repeat(50_000)}`;
  assertEquals(auditRows(wide).length, 50_000);
});

Deno.test("canvas stories: only the canvas's own TypeScript modules are read", () => {
  assert(isCanvasModule("scene.ts"));
  assert(!isCanvasModule("scene.test.ts"));
  assert(!isCanvasModule("types.d.ts"));
  assert(!isCanvasModule("README.md"));
  assert(!isCanvasModule("scene.ts.orig"));
});

Deno.test("canvas stories: the canvas's modules are read with their folders, in order", async () => {
  const modules = await canvasModules(`${ROOT}packages/canvas/src`);
  assertEquals(modules, [...modules].sort());
  assert(modules.includes("blocks/registry.ts"));
  assert(modules.every((module) => !module.includes("\\")));
});

Deno.test("canvas stories: a folder that is not there is an honest refusal", async () => {
  await assertRejects(
    () => canvasModules(`${ROOT}packages/canvas/no-such-folder`),
    Deno.errors.NotFound,
  );
});
