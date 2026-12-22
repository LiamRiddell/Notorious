/**
 * @module
 * The vault's recipes as the command palette's stories show them (recipePalette.ts, #1777): three
 * saved scripts of different authors and scopes, none, one named at the longest a name may be, and
 * a vault whose recipes cannot be read, each as a stand-in for the core that lists them and
 * remembers which one a story ran. The palette reads them after it opens, as it reads the core's.
 */
import { MAX_RECIPE_NAME, type Recipe } from "@notorious/protocol/recipe";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { RecipeAccess } from "../../packages/app/src/recipePalette.ts";

/**
 * The script blob every fixture recipe names; a story never reads it.
 */
const BLOB = `${"0".repeat(64)}.json`;

/**
 * Which recipes a story's vault has: three, none, one with a name of 120 characters, or a read
 * that fails.
 */
export type RecipeFixture = "three" | "none" | "long" | "failing";

/**
 * The three recipes: an agent's that changed every board, an agent's that only read every board,
 * and a person's that changed two boards. The first has a long description, to show it cut.
 */
export const STORY_RECIPES: readonly Recipe[] = [
  {
    id: "tidy",
    name: "Tidy up the notes",
    description: "Lines every note up in a grid, a column for each color, and gives the stickies " +
      "that wander off the board a place again, so a board that grew in a meeting reads as one.",
    author: { kind: "agent", name: "Planner" },
    scope: { readOnly: false, boards: "all" },
    script: BLOB,
  },
  {
    id: "count",
    name: "Count the stickies",
    description: "Says how many stickies each color has.",
    author: { kind: "agent", name: "Reader" },
    scope: { readOnly: true, boards: "all" },
    script: BLOB,
  },
  {
    id: "review",
    name: "Move the review frame",
    description: "",
    author: { kind: "person", name: "Sam" },
    scope: { readOnly: false, boards: ["b1", "b2"] },
    script: BLOB,
  },
];

/**
 * The recipe whose name is the longest a name may be.
 */
export const LONG_RECIPE: Recipe = {
  id: "long",
  name:
    "Tidy up every note into a grid by color, then frame the whole board and fit it to the screen so the meeting starts on a clean board of notes"
      .slice(0, MAX_RECIPE_NAME),
  description: "",
  author: { kind: "agent", name: "Planner" },
  scope: { readOnly: false, boards: "all" },
  script: BLOB,
};

/**
 * The ids of the recipes the stories ran, oldest first.
 */
export const recipesRun: string[] = [];

/**
 * What the stand-in was asked, oldest first: each read as `list` and each run as `run:` and its
 * id, so a play that finds a recipe was not run can say what happened instead.
 */
export const recipeLog: string[] = [];

/**
 * A palette's recipes for a story, and a run that is remembered.
 */
export function storyRecipeAccess(kind: RecipeFixture = "three"): RecipeAccess {
  return {
    list: () => {
      recipeLog.push("list");
      if (kind === "failing") {
        return Promise.reject(
          new InvalidOperationError({
            message: "the vault's recipes could not be read",
            context: { what: "recipe" },
          }),
        );
      }
      if (kind === "none") return Promise.resolve([]);
      return Promise.resolve(kind === "long" ? [LONG_RECIPE] : STORY_RECIPES);
    },
    run: (id) => {
      recipeLog.push(`run:${id}`);
      recipesRun.push(id);
      return Promise.resolve();
    },
  };
}
