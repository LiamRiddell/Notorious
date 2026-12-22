/**
 * @module
 * The core's side of recipes (ADR-0511, #1777): the eight `vault.recipe.*` commands run on the vault
 * worker's recipe store, and the recipes as a vault's export writes them. A recipe's header, who
 * saved it and the scope it was saved under, is written here from who calls (a person, or an agent
 * with its scope), never from the command's input, so it is true; it is shown and never applied,
 * since whoever runs a recipe runs it under their own scope.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["vault.recipe.save, update"] --> HEADER["header from the caller: person, or agent and scope"]
 *   HEADER --> WORKER["vault worker: script blob, then the tree's entry"]
 *   EXPORT["a vault's export"] --> FILES["Recipes/name.ts: JSON header in a comment, then the script"]
 * ```
 */
import {
  MAX_RECIPE_SCRIPT,
  type Recipe,
  RECIPE_LIST_ANSWER,
  RECIPE_SCOPE,
  RECIPE_SCRIPT_ANSWER,
  type RecipeHeader,
  REMOVED_RECIPE_LIST_ANSWER,
  type RemovedRecipe,
} from "@notorious/protocol/recipe";
import { type ExportBoardAt, safeFileName } from "@notorious/model";
import { check } from "@notorious/validation";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ownField } from "@notorious/validation";
import type { McpGateway, RunnerScope } from "@notorious/mcp-gateway";
import { runRecipeAsPerson } from "./recipeRun.ts";
import {
  type ContentExportVault,
  type VaultContent,
  vaultContentFiles,
} from "./contentExportRun.ts";
import type { WorkerFile } from "./exportThread.ts";
import type { VaultThread } from "./vaultThread.ts";
import { readVaultAnswer } from "./vaultThread.ts";

/**
 * Who a recipe command is run for: the person at the window, or an agent with the boards and the
 * command groups its scope names.
 */
export type RecipeCaller =
  | { readonly kind: "person"; readonly name: string }
  | {
    readonly kind: "agent";
    readonly name: string;
    readonly boards: "all" | readonly string[];
    readonly groups: readonly string[] | null;
  };

/**
 * What the recipe commands ask of the vault's thread.
 */
export type RecipeVault = Pick<VaultThread, "assetRequest">;

/**
 * The folder a vault's export keeps its recipes in, at the export's top.
 */
export const RECIPES_FOLDER = "Recipes";

/**
 * The format a recipe's exported file names in its header, beside its version.
 */
export const RECIPE_FILE_FORMAT = "notorious.recipe";

/**
 * Who a recipe command run for an agent is for: the agent's name as its session holds it, and the
 * boards and command groups of its scope. Without a scope, every board and every group.
 */
export function agentCaller(scope: RunnerScope | null, agent: string | null): RecipeCaller {
  return {
    kind: "agent",
    name: scope?.name ?? agent ?? "agent",
    boards: scope?.boards ?? "all",
    groups: scope?.groups ?? null,
  };
}

/**
 * The header a caller's recipe is saved with: who it is and the scope it holds. A scope that
 * cannot be written down (more boards or groups than a header holds) is refused, since a header
 * that says less than the caller held would not be true.
 */
export function headerOf(caller: RecipeCaller): RecipeHeader {
  const scope = caller.kind === "person" ? { readOnly: false, boards: "all" as const } : {
    readOnly: false,
    boards: caller.boards,
    ...(caller.groups === null ? {} : { groups: caller.groups }),
  };
  const author = { kind: caller.kind, name: caller.name };
  const read = check(RECIPE_SCOPE, scope);
  if (!read.ok) {
    throw new InvalidOperationError({
      message: "a recipe is not saved by a caller whose scope is too wide to record with it",
      context: { what: "recipe" },
    });
  }
  return { author, scope: read.value };
}

/**
 * The text of a field of an input already read through its command's schema, or null.
 */
function textOf(input: unknown, key: string): string | null {
  const value = ownField(input, key);
  return typeof value === "string" ? value : null;
}

/**
 * A message to the vault worker about recipes.
 */
type RecipeMessage = Readonly<Record<string, unknown>> & {
  readonly type: `vault.recipe.${string}`;
};

/**
 * Asks the vault worker for a recipe message and reads the recipes it answers.
 */
async function recipesAfter(
  vault: RecipeVault,
  message: RecipeMessage,
): Promise<readonly Recipe[]> {
  const value = await vault.assetRequest(message);
  return readVaultAnswer(RECIPE_LIST_ANSWER, value, "recipes").recipes;
}

/**
 * What a recipe command answers: the vault's recipes by name, and, for a save, the new recipe's id,
 * and for a read, the recipe's header and its script.
 */
export interface RecipeAnswer {
  /**
   * What a run printed, for `app.recipe.run`.
   */
  readonly output?: string;
  readonly recipes?: readonly Recipe[];
  /**
   * The recipes removed and kept, latest first, for `vault.recipe.deleted.list`.
   */
  readonly removed?: readonly RemovedRecipe[];
  readonly saved?: string;
  readonly recipe?: Recipe;
  readonly script?: string;
}

/**
 * Answers `vault.recipe.read`: the recipe's header from the list, and its latest script.
 */
async function readRecipe(vault: RecipeVault, id: string): Promise<RecipeAnswer> {
  const listed = await recipesAfter(vault, { type: "vault.recipe.list" });
  const found = listed.find((each) => each.id === id);
  if (found === undefined) {
    throw new NotFoundError({ message: "no such recipe", context: { what: "recipe" } });
  }
  const value = await vault.assetRequest({ type: "vault.recipe.read", recipe: id });
  return { recipe: found, script: readVaultAnswer(RECIPE_SCRIPT_ANSWER, value, "script").script };
}

/**
 * Answers `vault.recipe.save`: a new recipe under a new id, its header written from the caller.
 */
async function saveRecipe(
  vault: RecipeVault,
  input: unknown,
  caller: RecipeCaller,
  newId: () => string,
): Promise<RecipeAnswer> {
  const saved = newId();
  const recipes = await recipesAfter(vault, {
    type: "vault.recipe.save",
    recipe: saved,
    name: textOf(input, "name") ?? "",
    description: textOf(input, "description") ?? "",
    ...headerOf(caller),
    script: textOf(input, "script") ?? "",
  });
  return { saved, recipes };
}

/**
 * What a person's run of a recipe needs: the vault the window shows and the core's own gateway,
 * made when the first run asks for it.
 */
export interface RecipeRunner {
  readonly vault: string | null;
  gateway(): McpGateway;
}

/**
 * Runs one `vault.recipe.*` command on `vault`, its input read, for `caller`, and answers what the
 * command says it answers; `app.recipe.run` runs the recipe as the person through `run`'s
 * gateway. `newId` makes a new recipe's id.
 */
export async function runRecipeCommand(
  vault: RecipeVault,
  name: string,
  input: unknown,
  caller: RecipeCaller,
  newId: () => string,
  run?: RecipeRunner,
): Promise<RecipeAnswer> {
  const recipe = textOf(input, "recipe") ?? "";
  const description = textOf(input, "description");
  // Each command sends one message to the vault worker, which edits the tree or reads it.
  const edit = async (message: RecipeMessage): Promise<RecipeAnswer> => ({
    recipes: await recipesAfter(vault, message),
  });
  switch (name) {
    case "vault.recipe.list":
      return await edit({ type: "vault.recipe.list" });
    case "vault.recipe.read":
      return await readRecipe(vault, recipe);
    case "vault.recipe.save":
      return await saveRecipe(vault, input, caller, newId);
    case "vault.recipe.update":
      return await edit({
        type: "vault.recipe.update",
        recipe,
        ...headerOf(caller),
        script: textOf(input, "script") ?? "",
      });
    case "vault.recipe.rename":
      return await edit({
        type: "vault.recipe.rename",
        recipe,
        name: textOf(input, "name") ?? "",
        ...(description === null ? {} : { description }),
      });
    case "vault.recipe.remove":
      return await edit({ type: "vault.recipe.remove", recipe });
    case "vault.recipe.restore":
      return await edit({ type: "vault.recipe.restore", recipe });
    case "vault.recipe.deleted.list": {
      const value = await vault.assetRequest({ type: "vault.recipe.deleted.list" });
      return { removed: readVaultAnswer(REMOVED_RECIPE_LIST_ANSWER, value, "removed").removed };
    }
    case "app.recipe.run":
      if (run === undefined) throw notRecipeCommand(name);
      return await runRecipeAsPerson(run.gateway(), caller.name, run.vault, recipe);
    default:
      throw notRecipeCommand(name);
  }
}

/**
 * The refusal for a command that is not one this module runs.
 */
function notRecipeCommand(name: string): NotFoundError {
  return new NotFoundError({
    message: `${name.slice(0, 64)} is not a recipe command`,
    context: { what: "command" },
  });
}

/**
 * A recipe as its export writes it: a block comment holding the JSON header (the format, its
 * version, the name, what it is for, the author and the scope it was saved under), then the
 * script's own text. A `*` and `/` in a name or a description are written as JSON escapes, so the
 * comment is closed once, by the header's own end.
 */
export function recipeFileText(recipe: Recipe, script: string): string {
  const header = JSON.stringify(
    {
      format: RECIPE_FILE_FORMAT,
      version: 1,
      name: recipe.name,
      description: recipe.description,
      author: recipe.author,
      scope: recipe.scope,
    },
    null,
    2,
  ).replaceAll("*/", "*\\u002f");
  const lines = header.split("\n").map((line) => ` * ${line}`);
  return `/**\n${lines.join("\n")}\n */\n${script}${script.endsWith("\n") ? "" : "\n"}`;
}

/**
 * One recipe's script, or null when it cannot be read: a blob that is gone or was changed outside
 * the app; why is logged.
 */
async function readScript(vault: RecipeVault, recipe: string): Promise<string | null> {
  try {
    const value = await vault.assetRequest({ type: "vault.recipe.read", recipe });
    return readVaultAnswer(RECIPE_SCRIPT_ANSWER, value, "script").script;
  } catch (error) {
    return loggedFallback(error, null, "core");
  }
}

/**
 * The vault's recipes as its export writes them, each as `Recipes/<name>.ts` under the export's
 * top folder `top`, names made safe and numbered when two read the same. A recipe whose script
 * cannot be read is left out rather than failing the export; why is logged.
 */
export async function recipeExportFiles(vault: RecipeVault, top: string): Promise<WorkerFile[]> {
  const listed = await recipesAfter(vault, { type: "vault.recipe.list" });
  const taken = new Set<string>();
  const files: WorkerFile[] = [];
  for (const recipe of listed) {
    const script = await readScript(vault, recipe.id);
    if (script === null || script.length > MAX_RECIPE_SCRIPT) continue;
    const file = safeFileName(recipe.name, ".ts", taken);
    files.push({ name: `${top}/${RECIPES_FOLDER}/${file}`, text: recipeFileText(recipe, script) });
  }
  return files;
}

/**
 * What a vault's export writes for the vault's own content: the files the boards' pointers write
 * (`vaultContentFiles`) and the recipes beside them in their folder. A project's export is the
 * project's and writes no recipes, so only the vault's export calls this.
 */
export async function vaultAndRecipeFiles(
  vault: ContentExportVault,
  name: string,
  boards: readonly ExportBoardAt[],
): Promise<VaultContent> {
  const content = await vaultContentFiles(vault, name, boards);
  // The boards' export makes its top folder from the vault's name the same way.
  const recipes = await recipeExportFiles(vault, safeFileName(name, "", new Set()));
  return { ...content, files: [...content.files, ...recipes] };
}
