/**
 * @module
 * The command palette (#493), run in both themes: Ctrl+K opens it over the board with the
 * keyboard in its field; typing narrows the commands and Enter runs one; the arrow keys move the
 * choice; Escape or a press outside closes it; words nothing matches say so; it is drawn at the
 * kit's palette sizes (#1211). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  paletteArrowsAndEscape,
  paletteKeepsAFieldItOpened,
  paletteKitSizes,
  paletteNoMatch,
  palettePressOutside,
  paletteRunsACommand,
} from "../../../storybook/harness/palettePlays.ts";
import { paletteClearSearch } from "../../../storybook/harness/paletteClearPlays.ts";
import {
  paletteRecipes,
  paletteRecipesCardHolds,
  paletteRecipesEscape,
  paletteRecipesFailing,
  paletteRecipesListed,
  paletteRecipesLongName,
  paletteRecipesNarrow,
  paletteRecipesNone,
} from "../../../storybook/harness/paletteRecipePlays.ts";
import {
  paletteRowsGlide,
  paletteRowsStillReduced,
} from "../../../storybook/harness/paletteGlidePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board: a frame holding three notes.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Command palette",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 1, contextUi: true, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A word narrows the list to one command and Enter runs it.
 */
export const RunsACommand: Story<BoardStoryArgs> = {
  name: "Type a word and run a command",
  play: paletteRunsACommand,
};

/**
 * The arrow keys move the choice, wrapping; Escape closes without running.
 */
export const ArrowsAndEscape: Story<BoardStoryArgs> = {
  name: "Arrow keys and Escape",
  play: paletteArrowsAndEscape,
};

/**
 * Nothing matches.
 */
export const NoMatch: Story<BoardStoryArgs> = {
  name: "No command matches",
  play: paletteNoMatch,
};

/**
 * Clear search empties the field and gives it the keyboard back.
 */
export const ClearSearch: Story<BoardStoryArgs> = {
  name: "Clear search after no command matches",
  play: paletteClearSearch,
};

/**
 * Narrowing the words, the rows that stay glide to their places.
 */
export const RowsGlide: Story<BoardStoryArgs> = {
  name: "Rows that stay glide as the words narrow",
  tags: ["unsteady-picture"],
  play: paletteRowsGlide,
};

/**
 * Under reduced motion the rows do not move.
 */
export const RowsReducedMotion: Story<BoardStoryArgs> = {
  name: "Reduced motion: the rows do not glide",
  play: paletteRowsStillReduced,
};

/**
 * A press outside closes it; a press inside does not.
 */
export const PressOutside: Story<BoardStoryArgs> = {
  name: "A press outside closes it",
  play: palettePressOutside,
};

/**
 * The kit's sizes: palette-width, one-line rows 40 high padded 12 (#1211).
 */
export const KitSizes: Story<BoardStoryArgs> = {
  name: "Drawn at the kit's sizes",
  play: paletteKitSizes,
};

/**
 * The vault's recipes after the palette's commands: each row says who saved it and for what, that
 * it runs with the person's own access, and choosing one runs it as the person (#1777).
 */
export const Recipes: Story<BoardStoryArgs> = {
  name: "Recipes: saved scripts run as you",
  args: { recipes: "three" },
  play: paletteRecipes,
};

/**
 * A command that opens a field (Find on the board) keeps the keyboard there when the palette goes.
 */
export const RecipesFieldKept: Story<BoardStoryArgs> = {
  name: "Recipes: a command that opens a field keeps the keyboard",
  play: paletteKeepsAFieldItOpened,
};

/**
 * Escape closes the palette without running a recipe that was narrowed to.
 */
export const RecipesEscape: Story<BoardStoryArgs> = {
  name: "Recipes: Escape runs none",
  args: { recipes: "three" },
  play: paletteRecipesEscape,
};

/**
 * The palette left open on the recipes, typed "recipe": each row says who saved it and for what,
 * and that it runs with the person's own access (#1777).
 */
export const RecipesListed: Story<BoardStoryArgs> = {
  name: "Recipes: listed with who saved them and for what",
  args: { recipes: "three" },
  play: paletteRecipesListed,
};

/**
 * A vault with no recipe: the palette lists its own commands and no recipe row, and draws no
 * detail line for a command.
 */
export const RecipesNone: Story<BoardStoryArgs> = {
  name: "Recipes: none saved",
  args: { recipes: "none" },
  play: paletteRecipesNone,
};

/**
 * The vault's recipes cannot be read: the palette goes on with its own commands, and the notice
 * says why.
 */
export const RecipesFailing: Story<BoardStoryArgs> = {
  name: "Recipes: the read fails",
  args: { recipes: "failing" },
  play: paletteRecipesFailing,
};

/**
 * A recipe named at the longest a name may be: the row's title is cut by the row, never the
 * palette's width, and the detail line shows the saved words whole.
 */
export const RecipesLongName: Story<BoardStoryArgs> = {
  name: "Recipes: a name of 120 characters",
  args: { recipes: "long" },
  play: paletteRecipesLongName,
};

/**
 * The card keeps its height as the choice goes from a command to a recipe: typed "count", a
 * command is chosen first and the recipe second, and the palette is as tall on either.
 */
export const RecipesCardHolds: Story<BoardStoryArgs> = {
  name: "Recipes: the card keeps its height",
  args: { recipes: "three" },
  play: paletteRecipesCardHolds,
};

/**
 * A palette under 480 wide: the kit hides each row's hint, the detail line stays, and the clause
 * that the run is with the person's own access is in view without scrolling.
 */
export const RecipesNarrow: Story<BoardStoryArgs> = {
  name: "Recipes: under 480 wide the detail stays",
  args: { recipes: "three" },
  play: paletteRecipesNarrow,
};
