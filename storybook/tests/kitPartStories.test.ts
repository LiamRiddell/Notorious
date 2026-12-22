import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  isPartSource,
  missingStories,
  partsNamedIn,
  readDrawnParts,
  storiedParts,
} from "../scripts/kitPartCoverage.ts";

/**
 * A folder of the repository, as a path.
 */
function repositoryPath(relative: string): string {
  return fromFileUrl(new URL(`../../${relative}`, import.meta.url));
}

Deno.test("kit stories: every kit part the app or the canvas draws has a Kit/Parts story", async () => {
  const drawn = await readDrawnParts([
    repositoryPath("packages/app/src"),
    repositoryPath("packages/canvas/src"),
  ]);
  const storied = storiedParts(
    await Deno.readTextFile(repositoryPath("packages/ui/stories/kit.stories.tsx")),
  );
  // The app draws about seventy parts; far fewer means the sources were not read.
  assert(drawn.size >= 60, `only ${drawn.size} parts found drawn`);
  assert(drawn.has("TitleBar") && drawn.has("Button") && drawn.has("SidebarItem"));
  assertEquals(
    missingStories(drawn, storied),
    [],
    "give each part a story in packages/ui/stories/kit.stories.tsx (#1378)",
  );
});

Deno.test("kit stories: a part is a capitalized name after Nui., wherever it is written", () => {
  const source = [
    `<Nui.Button variant="ghost">Go</Nui.Button>`,
    `const tokens = Nui.Highlight.tokenize(text);`,
    `// Drawn beside Nui.Sidebar in the settings screen.`,
    `const size = Nui.utils.px("space-2");`,
    `{...props}<Nui.Toolbar><Nui.ToolbarButton label="Undo" /></Nui.Toolbar>`,
  ].join("\n");
  assertEquals(
    [...partsNamedIn(source)].sort(),
    ["Button", "Highlight", "Sidebar", "Toolbar", "ToolbarButton"],
  );
});

Deno.test("kit stories: names that only look like a part are not read as one", () => {
  // Another object's member, a member of a member, a space after the dot, a lower-case
  // helper and letters that look Latin and are not.
  const source = [
    "MyNui.Button",
    "kit.Nui.Dialog",
    "Nui. Menu",
    "Nui.utils",
    "Nui.Вutton",
    "nui.Button",
    "$Nui.Sheet",
  ].join("\n");
  assertEquals([...partsNamedIn(source)], []);
});

Deno.test("kit stories: prototype names and hostile text never break the reading", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals([...partsNamedIn(`Nui.${word}`)], [], word);
    assertEquals([...storiedParts(`part("${word}")`)], [], word);
  }
  for (const text of TEXT_EDGES) {
    assertEquals(partsNamedIn(text).size, 0);
    assertEquals(storiedParts(text).size, 0);
  }
  // A capitalized prototype-like name is read as a part like any other, and a set holds it.
  assertEquals([...partsNamedIn("Nui.Constructor")], ["Constructor"]);
  assertEquals(missingStories(new Set(["Constructor"]), new Set()), ["Constructor"]);
});

Deno.test("kit stories: an oversized name or source is read without a runaway", () => {
  const long = `Nui.${"A".repeat(65)}`;
  assertEquals(partsNamedIn(long).size, 0);
  assertEquals(storiedParts(`part("${"B".repeat(65)}")`).size, 0);
  const huge = `<Nui.Badge />\n`.repeat(50_000);
  assertEquals([...partsNamedIn(huge)], ["Badge"]);
});

Deno.test("kit stories: a story is a part() call with the part's name, on one line or two", () => {
  const source = [
    `export const Button = part("Button", press("button", "Pressed"));`,
    `export const ChangedFoldedNote = part(\n  "ChangedFoldedNote",\n  (root) => {},\n);`,
    `function part(name: string): Story<KitArgs> {`,
    `export const Spaced = part( "Spaced" );`,
    `export const Quoted = part('Single');`,
  ].join("\n");
  assertEquals([...storiedParts(source)].sort(), ["Button", "ChangedFoldedNote", "Spaced"]);
});

Deno.test("kit stories: the missing parts are listed once each, in order", () => {
  const drawn = new Set(["Tooltip", "Badge", "Button", "AskBar"]);
  const storied = new Set(["Button", "FoldedNote"]);
  assertEquals(missingStories(drawn, storied), ["AskBar", "Badge", "Tooltip"]);
  assertEquals(missingStories(new Set(), storied), []);
  assertEquals(missingStories(drawn, drawn), []);
});

Deno.test("kit stories: only hand-written sources are read, never tests or declarations", () => {
  assert(isPartSource("toolRail.tsx"));
  assert(isPartSource("solveTokens.ts"));
  assert(!isPartSource("toolRail.test.tsx"));
  assert(!isPartSource("index.d.ts"));
  assert(!isPartSource("bundle.css"));
  assert(!isPartSource("notes.md"));
  assert(!isPartSource("toolRail.tsx.orig"));
});

Deno.test("kit stories: a folder that is not there is an honest refusal", async () => {
  // A missing folder is reported, never read as one that draws no parts.
  await assertRejects(
    () => readDrawnParts([repositoryPath("packages/app/no-such-folder")]),
    Deno.errors.NotFound,
  );
});
