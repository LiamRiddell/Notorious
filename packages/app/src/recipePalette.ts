/**
 * @module
 * The vault's recipes in the command palette (ADR-0511, #1777): a saved script is a row, "Run
 * recipe: its name", and choosing it runs `app.recipe.run`. The run is the person's own, under
 * their scope and never the author's: the header, who saved it and what that scope could do, is
 * only shown, and the row says so in words. The row's hint is one clipped line, so the chosen
 * row's whole words are also drawn in the palette's detail line (the kit's
 * `nui-command-palette__detail`), trusted words first and the agent's description after them. The recipes are read when the
 * palette opens, after its own rows are listed, so a slow or failing vault never holds the
 * palette back; a read that fails is said as the notice and the palette goes on without them.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["The palette opens"] --> OWN["Its own rows, at once"]
 *   OPEN --> READ["vault.recipe.list"]
 *   READ -->|"the recipes"| ROWS["Rows: Run recipe: name, who saved it and for what"]
 *   READ -->|"refused"| SAID["The notice says why"]
 *   ROWS -->|"chosen"| RUN["app.recipe.run, as the person"]
 * ```
 */
import { type Recipe, RECIPE_ID, RECIPE_LIST_ANSWER } from "@notorious/protocol/recipe";
import { check, unknownValue } from "@notorious/validation";
import type { Bridge } from "./bridge.ts";
import type { PaletteRow, PaletteSource } from "./commandPalette.ts";
import { translate } from "./language.ts";
import { sayRefusal } from "./navigation.ts";
import { useNavStore } from "./navStore.ts";

/**
 * What a recipe row's name starts with: the rest is the recipe's id, which names the row so two
 * recipes of one name stay two rows.
 */
export const RECIPE_ROW_PREFIX = "recipe:";

/**
 * The longest description shown beside a recipe, in characters.
 */
export const MAX_RECIPE_HELP = 160;

/**
 * Where a palette's recipes come from and how one runs.
 */
export interface RecipeAccess {
  /**
   * The vault's recipes, by name.
   */
  list(): Promise<readonly Recipe[]>;
  /**
   * Runs the recipe `id` as the person; rejects with the core's refusal.
   */
  run(id: string): Promise<void>;
}

/**
 * The name of the row for recipe `id`.
 */
export function recipeRowName(id: string): string {
  return `${RECIPE_ROW_PREFIX}${id}`;
}

/**
 * The recipe id a row names, or null for a row that is not a recipe's or whose id is not one.
 */
export function recipeIdOf(name: string): string | null {
  if (!name.startsWith(RECIPE_ROW_PREFIX)) return null;
  const id = name.slice(RECIPE_ROW_PREFIX.length);
  return check(RECIPE_ID, id).ok ? id : null;
}

/**
 * What a recipe's saved scope could do, in words: change every board or some of them, or only
 * read them. It is shown, never applied.
 */
export function scopeWords(scope: Recipe["scope"]): string {
  if (scope.boards === "all") {
    return translate(scope.readOnly ? "palette.scopeAllRead" : "palette.scopeAllWrite");
  }
  const count = scope.boards.length;
  return translate(scope.readOnly ? "palette.scopeSomeRead" : "palette.scopeSomeWrite", { count });
}

/**
 * The words beside a recipe's name: first the palette's own, who saved it and what that scope
 * could do, and that it runs with the person's access and not theirs, then the description, cut
 * short. The description is the agent's text, so it never comes before what the palette says.
 */
export function recipeHelp(recipe: Recipe): string {
  const description = recipe.description.replace(/\s+/g, " ").trim();
  const cut = description.length > MAX_RECIPE_HELP
    ? `${description.slice(0, MAX_RECIPE_HELP - 1)}…`
    : description;
  const saved = translate("palette.recipeSaved", {
    author: recipe.author.name,
    scope: scopeWords(recipe.scope),
  });
  return cut === "" ? saved : `${saved} ${cut}`;
}

/**
 * The palette's rows for `recipes`, in the order given.
 */
export function recipeRows(recipes: readonly Recipe[]): PaletteRow[] {
  return recipes.map((recipe) => {
    const help = recipeHelp(recipe);
    // The row's hint is one clipped line; the same words, whole, go to the palette's detail line.
    return {
      name: recipeRowName(recipe.id),
      title: translate("palette.recipeTitle", { name: recipe.name }),
      help,
      keys: [],
      detail: help,
    };
  });
}

/**
 * What the palette says about a recipe: told as the notice, and to the page's watchdog or the
 * notice when it fails.
 */
export interface RecipeSayings {
  /**
   * Says `text` to the person, as the notice.
   */
  said(text: string): void;
  /**
   * Hears a failure: a read of the recipes or a run that was refused.
   */
  failed(error: unknown): void;
}

/**
 * The palette's own sayings: the notice, and a refusal said as the notice.
 */
export const NOTICE_SAYINGS: RecipeSayings = {
  said: (text) => useNavStore.getState().setNotice(text),
  failed: sayRefusal,
};

/**
 * `source` and the recipes of `recipes`, which arrive once the palette has opened. A row that is
 * a recipe's runs through `recipes`, says "Ran recipe: name" when it is done and is not run again
 * while it is under way (a second Enter on a slow run); any other row runs through `source`. A
 * read that fails, the source's or the recipes', is heard by `sayings.failed` and leaves the
 * palette with the rows it has.
 */
export function withRecipes(
  source: PaletteSource,
  recipes: RecipeAccess | null,
  sayings: RecipeSayings = NOTICE_SAYINGS,
): PaletteSource {
  if (recipes === null) return source;
  // The names of the recipes read, for "Ran recipe: name", and the recipes under way now.
  const names = new Map<string, string>();
  const running = new Set<string>();
  return {
    rows: () => source.rows(),
    later: async () => {
      let own: readonly PaletteRow[] = [];
      // Both reads are inside the try: a source's rows that fail, or the vault's recipes, are
      // heard and the palette goes on with the rows it has.
      try {
        own = await source.later?.() ?? [];
        const listed = await recipes.list();
        for (const one of listed) names.set(one.id, one.name);
        return [...own, ...recipeRows(listed)];
      } catch (error) {
        sayings.failed(error);
        return own;
      }
    },
    run: (name) => {
      const id = recipeIdOf(name);
      if (id === null) return source.run(name);
      // A second Enter on a recipe still under way runs nothing: one press, one run.
      if (running.has(id)) return;
      running.add(id);
      void recipes.run(id).then(
        () => sayings.said(translate("palette.recipeRan", { name: names.get(id) ?? id })),
        sayings.failed,
      ).finally(() => running.delete(id));
    },
  };
}

/**
 * The recipes of the vault `bridge` is open on: read with `vault.recipe.list`, run with
 * `app.recipe.run`, whose refusal (a recipe gone, a board the person cannot reach) is said as the
 * notice and never thrown.
 */
export function bridgeRecipes(bridge: Bridge): RecipeAccess {
  return {
    list: async () => (await bridge.command("vault.recipe.list", {}, RECIPE_LIST_ANSWER)).recipes,
    run: async (id) => {
      await bridge.command("app.recipe.run", { recipe: id }, unknownValue());
    },
  };
}
