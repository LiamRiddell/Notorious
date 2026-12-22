/// <reference lib="dom" />
/**
 * @module
 * The vault's recipes in the command palette (recipePalette.ts, #1777), on the small board: the
 * palette opens with its own commands at once and the recipes arrive after, each a row "Run
 * recipe: its name" named by its id; the chosen row's words are drawn whole in the palette's
 * detail line, the palette's own first (who saved it, what that scope could do, that it runs with
 * the person's access and not theirs) and the agent's description after, and the plays check that
 * line is on screen and not cut, which the row's one clipped hint is not; typing a word narrows
 * to one; Enter runs it as the person, says so as the notice and the palette goes; Escape runs
 * nothing and gives the keyboard back. A vault with no recipe, one whose recipes cannot be read
 * and one named at the longest a name may be each leave the palette whole.
 */
import { MAX_RECIPE_NAME } from "@notorious/protocol/recipe";
import { useNavStore } from "../../packages/app/src/navStore.ts";
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { keyOnFocus } from "./railPlays.ts";
import { recipeLog, recipesRun } from "./recipeFixtures.ts";
import { expectTypeStyle } from "./typeStyleChecks.ts";

/**
 * Starts a play clean: the palette closed (the store's flag outlives a play that stopped with it
 * open), what the stand-in heard and ran forgotten, and no notice.
 */
async function startClean(): Promise<void> {
  useAppStore.getState().setCommandBar(false);
  recipesRun.length = 0;
  recipeLog.length = 0;
  useNavStore.getState().setNotice(null);
  await settledHarness();
}

/**
 * The palette's field.
 */
function field(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>("[data-command-palette] input");
  if (input === null) throw new StoryCheckError("no command palette");
  return input;
}

/**
 * The name of the row that is chosen now.
 */
function chosen(): string {
  return document.querySelector("[data-command-palette] [aria-selected='true']")
    ?.getAttribute("data-command") ?? "";
}

/**
 * The recipe rows the palette lists now, by the row's name, in order.
 */
function recipeRows(): string[] {
  return [...document.querySelectorAll("[data-command-palette] [data-command^='recipe:']")]
    .map((row) => row.getAttribute("data-command") ?? "");
}

/**
 * The palette's detail line, or null when none is drawn.
 */
function detailLine(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-command-palette] [data-palette-detail]");
}

/**
 * The words of the row that runs `name`: its title and its hint.
 */
function wordsOf(name: string): { readonly title: string; readonly help: string } {
  const row = document.querySelector(`[data-command-palette] [data-command='${name}']`);
  if (row === null) throw new StoryCheckError(`no row ${name}`);
  return {
    title: row.querySelector(".nui-command-palette__label")?.textContent ?? "",
    help: row.querySelector(".nui-command-palette__hint")?.textContent ?? "",
  };
}

/**
 * The chosen row's words in the detail line: the one of the stacked words that shows.
 */
function chosenWords(): HTMLElement {
  const words = detailLine()?.querySelector<HTMLElement>("[data-chosen='true']");
  if (words === null || words === undefined) throw new StoryCheckError("no row's words show");
  return words;
}

/**
 * The palette card's height now.
 */
function cardHeight(): number {
  const card = document.querySelector<HTMLElement>("[data-command-palette]");
  if (card === null) throw new StoryCheckError("no command palette");
  // The layout height: the card's bounding box also follows the scale it enters with, which a read
  // while it settles would take for a change of height.
  return card.offsetHeight;
}

/**
 * Checks the detail line is the stacked cell it is built as: every row's words start at one
 * place, only the chosen row's are shown (the others are `visibility: hidden`, so they take room
 * and are seen by no one), and the whole line is hidden from a screen reader, which the option
 * already tells.
 */
function expectStacked(detail: HTMLElement): void {
  const spans = [...detail.querySelectorAll<HTMLElement>(":scope > span")];
  expectTrue(spans.length >= 1, "the line holds the words of the listed rows");
  const first = spans[0]?.getBoundingClientRect();
  // Each row's words start where the first's do, and only the chosen row's show.
  for (const span of spans) {
    const box = span.getBoundingClientRect();
    expectTrue(
      first !== undefined && Math.abs(box.top - first.top) < 1 &&
        Math.abs(box.left - first.left) < 1,
      "every row's words start at one place",
    );
    const shown = span.getAttribute("data-chosen") === "true";
    expectEqual(
      getComputedStyle(span).visibility,
      shown ? "visible" : "hidden",
      "only the chosen row's words are shown",
    );
  }
  // One row is chosen, and the whole line is for the eyes alone.
  const chosenCount = spans.filter((span) => span.getAttribute("data-chosen") === "true").length;
  expectEqual(chosenCount, 1, "one row's words are chosen");
  expectEqual(
    detail.getAttribute("aria-hidden"),
    "true",
    "the line is hidden from a screen reader",
  );
}

/**
 * Checks the chosen row's words are on screen and say `words` whole: drawn (not `display: none`,
 * not hidden, not of no size), not cut (nothing of the line's text past its box, across or down),
 * and inside the palette's card and the window. The row's own hint fails the second check, which
 * is why the line is there.
 */
function expectDetailSays(words: readonly string[]): void {
  const detail = detailLine();
  if (detail === null) throw new StoryCheckError("no detail line is drawn");
  const shown = chosenWords();
  expectStacked(detail);
  // Drawn: a size, and none of the ways a line is there and not shown.
  const style = getComputedStyle(shown);
  expectTrue(
    style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0,
    "the chosen row's words are drawn",
  );
  const box = shown.getBoundingClientRect();
  expectTrue(box.width > 0 && box.height > 0, "the chosen row's words have a size");
  expectTrue(
    detail.scrollWidth <= detail.clientWidth + 1 && detail.scrollHeight <= detail.clientHeight + 1,
    `no part of the detail line is cut (${detail.scrollWidth}x${detail.scrollHeight} in ` +
      `${detail.clientWidth}x${detail.clientHeight})`,
  );
  // Placed: inside the card the palette is drawn on, and inside the window.
  const card = document.querySelector("[data-command-palette]")?.getBoundingClientRect();
  expectTrue(
    card !== undefined && box.left >= card.left - 1 && box.right <= card.right + 1 &&
      box.bottom <= card.bottom + 1 && box.bottom <= globalThis.innerHeight,
    "the chosen row's words sit inside the palette and the window",
  );
  // Said: every part asked for is there, and the palette's own words come first.
  const text = shown.textContent ?? "";
  for (const word of words) {
    expectTrue(text.includes(word), `the detail line says "${word}": ${text}`);
  }
  expectTrue(text.startsWith("Saved by"), `the palette's own words come first: ${text}`);
}

/**
 * Checks the clause `clause` of the chosen row's words is in view without scrolling: its text lies
 * within the detail line's own box, which a line that scrolls would not show.
 */
function expectClauseInView(clause: string): void {
  const detail = detailLine();
  const node = chosenWords().firstChild;
  if (detail === null || node === null) throw new StoryCheckError("no detail line is drawn");
  const at = (node.textContent ?? "").indexOf(clause);
  expectTrue(at >= 0, `the words say "${clause}"`);
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, at + clause.length);
  const spot = range.getBoundingClientRect();
  const box = detail.getBoundingClientRect();
  expectTrue(
    detail.scrollTop === 0 && spot.top >= box.top - 1 && spot.bottom <= box.bottom + 1,
    `"${clause}" is in view without scrolling`,
  );
}

/**
 * Opens the palette with Ctrl+/, waits for the keyboard to be in its field, types a word the
 * recipes share and waits for them to arrive after the commands.
 */
async function openWithRecipes(): Promise<void> {
  await keyOnFocus("/", { ctrlKey: true });
  await waitUntil(() => document.querySelector("[data-command-palette]") !== null, "the palette");
  await waitUntil(() => document.activeElement === field(), "the keyboard in the field");
  // With nothing typed the palette lists the first fifty commands by title, so a recipe, which
  // sorts under R, is found by typing, as a command late in the alphabet is.
  typeInto(field(), "recipe");
  await waitUntil(() => recipeRows().length >= 1, "the recipes after the commands");
}

/**
 * Opens the palette on a vault with no recipes, or recipes that cannot be read, and types `word`.
 */
async function openAndType(word: string): Promise<void> {
  await keyOnFocus("/", { ctrlKey: true });
  await waitUntil(() => document.querySelector("[data-command-palette]") !== null, "the palette");
  await waitUntil(() => document.activeElement === field(), "the keyboard in the field");
  typeInto(field(), word);
  await waitUntil(
    () => document.querySelector("[data-command-palette] [data-command]") !== null,
    "a row",
  );
}

/**
 * Walks the three recipe rows with Down, checking each chosen row's detail line says its saved
 * words whole and on screen, the palette's own before the description, and that the card is as
 * tall for each.
 */
async function walkTheRowsAndTheirDetail(): Promise<void> {
  expectEqual(chosen(), "recipe:tidy", "the first recipe is chosen");
  // The card is as tall for each of the three, though their words wrap to different lines.
  const height = cardHeight();
  expectDetailSays([
    "Saved by Planner, who could change every board.",
    "It runs with your own access, not theirs",
    "Lines every note up in a grid",
  ]);
  await keyOnFocus("ArrowDown");
  expectEqual(chosen(), "recipe:count", "Down moves to the next");
  expectEqual(cardHeight(), height, "the card keeps its height on the next recipe");
  expectDetailSays([
    "Saved by Reader, who could only read every board.",
    "It runs with your own access, not theirs: every board of this vault, with changes.",
    "Says how many stickies each color has.",
  ]);
  await keyOnFocus("ArrowDown");
  expectEqual(chosen(), "recipe:review", "and the next");
  expectEqual(cardHeight(), height, "and on the one with the shortest words");
  expectDetailSays(["Saved by Sam, who could change 2 boards.", "It runs with your own access"]);
}

/**
 * The recipes are listed after the palette's own commands; the chosen row's detail line says who
 * saved it and what that scope could do, and that it runs with the person's own access, before the
 * description, on screen and not cut, row by row; a recipe is run as the person by choosing it,
 * once, and the notice says so.
 */
export async function paletteRecipes(): Promise<void> {
  await startClean();
  await openWithRecipes();
  await waitUntil(() => recipeRows().length === 3, "the three recipes");
  expectEqual(
    recipeRows().join(","),
    "recipe:tidy,recipe:count,recipe:review",
    "the recipes, in the order the vault lists them",
  );
  const tidy = wordsOf("recipe:tidy");
  expectEqual(tidy.title, "Run recipe: Tidy up the notes", "the row says what it runs");
  expectTrue(
    tidy.help.startsWith("Saved by Planner"),
    "the row's hint starts with the palette's words",
  );
  await walkTheRowsAndTheirDetail();
  // Drawn as every row is: the title at 14 on 20, the hint muted at the caption size.
  expectTypeStyle(
    document.querySelector("[data-command='recipe:tidy'] .nui-command-palette__label"),
    "small",
  );
  expectTypeStyle(
    document.querySelector("[data-command='recipe:tidy'] .nui-command-palette__hint"),
    "caption",
  );
  expectTypeStyle(detailLine(), "caption");
  // The recipe's own words, as a person types them: a word alone ("count") also matches a
  // command of the palette (End the vote counts the dots), which then ranks first, and Enter runs
  // the row that is chosen. All the words of a name rank its row first.
  typeInto(field(), "Count the stickies");
  await waitUntil(() => chosen() === "recipe:count", "the recipe typed in full is the chosen row");
  await keyOnFocus("Enter");
  await waitUntil(
    () => document.querySelector("[data-command-palette]") === null,
    "the palette closed",
  );
  // The run is told in the turn after the palette goes (a microtask); a few frames are enough.
  await animationFrames(5);
  expectEqual(
    recipesRun.join(","),
    "count",
    `the one that was chosen ran, once (the stand-in heard: ${recipeLog.join(" ")})`,
  );
  await waitUntil(
    () => useNavStore.getState().notice === "Ran recipe: Count the stickies",
    "the notice says the recipe ran",
  );
}

/**
 * The palette is left open on the recipes, typed "recipe": it lists the three and draws the
 * chosen row's words whole under the list, so the picture shows what a person reads before
 * choosing one.
 */
export async function paletteRecipesListed(): Promise<void> {
  await startClean();
  await openWithRecipes();
  await waitUntil(() => recipeRows().length === 3, "the three recipes");
  expectEqual(
    recipeRows().join(","),
    "recipe:tidy,recipe:count,recipe:review",
    "the recipes, in the order the vault lists them",
  );
  expectDetailSays([
    "Saved by Planner, who could change every board.",
    "It runs with your own access",
  ]);
  expectEqual(recipesRun.length, 0, "opening the palette runs nothing");
}

/**
 * Words nothing matches say so even with recipes listed, and a recipe is not run by Escape, which
 * gives the keyboard back to where it was.
 */
export async function paletteRecipesEscape(): Promise<void> {
  await startClean();
  // The opener is a button the play puts in the page and focuses, so what the keyboard comes back
  // to is a named part and never the page's body.
  const opener = document.createElement("button");
  opener.textContent = "Opener";
  document.body.append(opener);
  opener.focus();
  expectEqual(document.activeElement === opener, true, "the opener has the keyboard");
  await openWithRecipes();
  typeInto(field(), "tidy");
  await waitUntil(() => recipeRows().join(",") === "recipe:tidy", "narrowed to the recipe by name");
  await keyOnFocus("Escape");
  await waitUntil(
    () => document.querySelector("[data-command-palette]") === null,
    "the palette closed",
  );
  expectEqual(recipesRun.length, 0, "Escape runs nothing");
  try {
    await waitUntil(() => document.activeElement === opener, "the keyboard back where it was");
  } finally {
    opener.remove();
  }
}

/**
 * A vault with no recipe: the palette lists its own commands, no recipe row, and no detail line
 * for a command.
 */
export async function paletteRecipesNone(): Promise<void> {
  await startClean();
  await openAndType("fit");
  // The read was made and answered nothing: wait for it, then look.
  await waitUntil(() => recipeLog.includes("list"), "the vault's recipes were read");
  await animationFrames(5);
  expectEqual(recipeRows().length, 0, "there is no recipe row");
  expectTrue(detailLine() === null, "a command draws no detail line");
}

/**
 * The vault's recipes cannot be read: the palette goes on with its own commands and the notice
 * says why.
 */
export async function paletteRecipesFailing(): Promise<void> {
  await startClean();
  await openAndType("fit");
  await waitUntil(
    () => useNavStore.getState().notice !== null,
    "the notice says the recipes could not be read",
  );
  expectEqual(recipeRows().length, 0, "there is no recipe row");
  expectTrue(
    document.querySelectorAll("[data-command-palette] [data-command]").length > 0,
    "the palette's own commands are still listed",
  );
}

/**
 * A recipe named at the longest a name may be: its row stays inside the palette (the title is
 * cut by the row, its words whole are the option's) and the detail line says the saved words
 * whole.
 */
export async function paletteRecipesLongName(): Promise<void> {
  await startClean();
  await openWithRecipes();
  await waitUntil(() => recipeRows().join(",") === "recipe:long", "the one recipe");
  const title = wordsOf("recipe:long").title;
  expectEqual(
    title.length,
    "Run recipe: ".length + MAX_RECIPE_NAME,
    "the title holds the whole name, whatever the row shows",
  );
  const row = document.querySelector("[data-command='recipe:long']")?.getBoundingClientRect();
  const card = document.querySelector("[data-command-palette]")?.getBoundingClientRect();
  expectTrue(
    row !== undefined && card !== undefined && row.left >= card.left - 1 &&
      row.right <= card.right + 1,
    "the row stays inside the palette",
  );
  expectDetailSays(["Saved by Planner, who could change every board."]);
}

/**
 * The card does not move as the choice goes from a command to a recipe: typed "count", the first
 * row is a command of the palette (End the vote counts the dots) and the second the recipe; the
 * card is as tall on either, since the detail line holds room for the words that will show.
 */
export async function paletteRecipesCardHolds(): Promise<void> {
  await startClean();
  await keyOnFocus("/", { ctrlKey: true });
  await waitUntil(() => document.querySelector("[data-command-palette]") !== null, "the palette");
  await waitUntil(() => document.activeElement === field(), "the keyboard in the field");
  typeInto(field(), "count");
  await waitUntil(() => recipeRows().includes("recipe:count"), "the recipe among the commands");
  const rows = [...document.querySelectorAll("[data-command-palette] [data-command]")]
    .map((row) => row.getAttribute("data-command") ?? "");
  const recipeAt = rows.indexOf("recipe:count");
  expectTrue(recipeAt > 0, `a command is listed before the recipe: ${rows.join(" ")}`);
  expectTrue(!chosen().startsWith("recipe:"), `a command is chosen first: ${chosen()}`);
  const onCommand = cardHeight();
  for (let step = 0; step < recipeAt; step += 1) await keyOnFocus("ArrowDown");
  expectEqual(chosen(), "recipe:count", "the recipe is chosen");
  expectEqual(cardHeight(), onCommand, "the card is as tall on the recipe as on the command");
  expectDetailSays(["Saved by Reader, who could only read every board."]);
}

/**
 * A palette under 480 wide, where the kit hides each row's hint: the detail line stays, and the
 * clause that the run is the person's own access is in view without scrolling.
 */
export async function paletteRecipesNarrow(): Promise<void> {
  await startClean();
  await openWithRecipes();
  await waitUntil(() => recipeRows().length === 3, "the three recipes");
  const card = document.querySelector<HTMLElement>("[data-command-palette]");
  if (card === null) throw new StoryCheckError("no command palette");
  // The palette's container is its card: a card 400 wide is under the kit's compact width.
  card.style.width = "400px";
  await animationFrames(3);
  const hint = document.querySelector("[data-command='recipe:tidy'] .nui-command-palette__hint");
  expectTrue(
    hint !== null && getComputedStyle(hint).display === "none",
    "the kit hides the row's hint under 480",
  );
  expectEqual(chosen(), "recipe:tidy", "the first recipe is chosen");
  expectDetailSays(["Saved by Planner, who could change every board."]);
  expectClauseInView("It runs with your own access, not theirs");
}
