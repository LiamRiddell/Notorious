/**
 * @module
 * Reads the feature files under `e2e/scenarios` and keeps the scenarios a run asked for (#4159):
 * by the words after `deno task scenarios`, by `--affected`, and by the kind of run the file
 * that registers them makes.
 */
import { fromFileUrl, join, relative } from "@std/path";
import { parseAffected } from "../../storybook/scripts/affectedRequest.ts";
import { type Reach, reachSince } from "./affected.ts";
import type { TakenBy } from "./claims.ts";
import { parseFeature, type Scenario, ScenarioError } from "./gherkin.ts";
import { kindOf, type RunKind, selectScenarios } from "./select.ts";

/**
 * The repository's root.
 */
export const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * Every `.feature` file under `folder`, in name order so a run reads the same each time. Throws
 * `scenario.invalid` for any other file there, hidden ones aside: a feature file whose name ends
 * in `.Feature` or `.feature.txt` would be left out of every run and nobody told.
 */
export async function featureFiles(folder: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await Array.fromAsync(Deno.readDir(folder));
  for (const entry of entries.sort((one, other) => one.name < other.name ? -1 : 1)) {
    const full = join(folder, entry.name);
    if (entry.isDirectory) found.push(...await featureFiles(full));
    else if (entry.name.endsWith(".feature")) found.push(full);
    else if (!entry.name.startsWith(".")) {
      throw new ScenarioError(
        "scenario.invalid",
        `${full} would never run: every file beside the scenarios is named <feature>.feature`,
      );
    }
  }
  return found;
}

/**
 * Every scenario of every feature file, each path from the root with forward slashes. `takenBy`
 * says what each step takes under it.
 */
export async function loadScenarios(takenBy: TakenBy): Promise<Scenario[]> {
  const all: Scenario[] = [];
  for (const file of await featureFiles(join(ROOT, "e2e", "scenarios"))) {
    all.push(...parseFeature(await Deno.readTextFile(file), relative(ROOT, file), takenBy));
  }
  return all;
}

/**
 * The scenarios of `all` that `words` and `reach` keep. `reach` null is a run without
 * `--affected`. Throws `scenario.selection.empty` when the words keep nothing; a change that
 * reaches nothing keeps nothing and is no failure.
 */
export function keptBy(
  all: readonly Scenario[],
  words: readonly string[],
  reach: Reach | null,
): Scenario[] {
  const selected = selectScenarios(all, words);
  if (reach === null || reach.all) return selected;
  return selected.filter((scenario) => reach.features.includes(scenario.path));
}

/**
 * The scenarios of `kind` that `args`, the words after `deno task scenarios`, ask for. One
 * `--affected` or `--affected=<revision>` among them keeps only what the change reaches. `takenBy` is
 * the step table's. Throws
 * `scenario.invalid` for an `--affected` that cannot be read.
 */
export async function loadSelected(
  kind: RunKind,
  args: readonly string[],
  takenBy: TakenBy,
): Promise<Scenario[]> {
  const options = args.filter((word) => word.startsWith("--affected"));
  const words = args.filter((word) => !word.startsWith("--affected"));
  let reach: Reach | null = null;
  for (const option of options) {
    const request = parseAffected(option);
    if (typeof request === "string") throw new ScenarioError("scenario.invalid", request);
    reach = await reachSince(ROOT, request.base);
  }
  return keptBy(await loadScenarios(takenBy), words, reach).filter((scenario) =>
    kindOf(scenario) === kind
  );
}
