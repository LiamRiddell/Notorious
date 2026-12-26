/**
 * @module
 * Which scenarios a run asked for (#4159): `deno task scenarios` runs them all, and the words
 * after it narrow that to a path, a tag or both. A selection that keeps nothing is refused, so
 * a misspelled tag never passes as a green run of no scenarios.
 */
import { type Scenario, ScenarioError } from "./gherkin.ts";
import { BOTH_THEMES_TAG, HELD_TAG, WINDOW_TAG } from "./tags.ts";

/**
 * The two kinds of run: the real core with no window, and the app's page in a browser on it.
 */
export type RunKind = "core" | "window";

/**
 * The themes a window scenario can run in.
 */
export type Theme = "light" | "dark";

/**
 * One run of a scenario: its test's name, the theme its window has, and whether its core opens the
 * features and plugins held back from release, as a scenario tagged `@held:<id>` needs.
 */
export interface ScenarioRun {
  readonly scenario: Scenario;
  readonly name: string;
  readonly kind: RunKind;
  readonly theme: Theme;
  readonly opensHeld: boolean;
}

/**
 * The kind of run `scenario` asks for: the window when tagged `@window`, else the core alone.
 */
export function kindOf(scenario: Scenario): RunKind {
  return scenario.tags.includes(WINDOW_TAG) ? "window" : "core";
}

/**
 * The runs of `scenario`: one, or one per theme when it is tagged `@both-themes`, each named
 * `<feature>: <scenario>` with the theme after it when there are two. Throws `scenario.invalid`
 * for `@both-themes` on a scenario with no window, which has no theme to be in.
 */
export function runsOf(scenario: Scenario): ScenarioRun[] {
  const kind = kindOf(scenario);
  const name = `${scenario.feature}: ${scenario.name}`;
  const opensHeld = scenario.tags.some((tag) => tag.startsWith(HELD_TAG));
  if (!scenario.tags.includes(BOTH_THEMES_TAG)) {
    return [{ scenario, name, kind, theme: "light", opensHeld }];
  }
  if (kind !== "window") {
    throw new ScenarioError(
      "scenario.invalid",
      `${scenario.path}:${scenario.line} is tagged ${BOTH_THEMES_TAG} without ${WINDOW_TAG}. ` +
        `Only a window has a theme.`,
    );
  }
  const themes: readonly Theme[] = ["light", "dark"];
  return themes.map((theme) => ({
    scenario,
    name: `${name} (${theme})`,
    kind,
    theme,
    opensHeld,
  }));
}

/**
 * The scenarios of `all` the `words` ask for. A word that starts with `@` is a tag, and a
 * scenario must carry every tag given; any other word is a path, and a scenario must be the
 * file at, or in a folder under, one of the paths given. A lone `--` is dropped. No words keeps
 * them all. Throws `scenario.selection.empty` when nothing is kept.
 */
export function selectScenarios(all: readonly Scenario[], words: readonly string[]): Scenario[] {
  const asked = words.map((word) => word.trim()).filter((word) => word !== "" && word !== "--");
  const tags = asked.filter((word) => word.startsWith("@"));
  const paths = asked
    .filter((word) => !word.startsWith("@"))
    .map((word) => word.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, ""));
  const kept = all.filter((scenario) =>
    tags.every((tag) => scenario.tags.includes(tag)) &&
    (paths.length === 0 ||
      paths.some((path) => scenario.path === path || scenario.path.startsWith(`${path}/`)))
  );
  if (kept.length === 0) {
    const what = asked.length === 0
      ? "There are no scenarios"
      : `No scenario is ${asked.join(" ")}`;
    throw new ScenarioError(
      "scenario.selection.empty",
      `${what}. A tag starts with @ and a path is under e2e/scenarios.`,
    );
  }
  return kept;
}
