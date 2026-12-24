/**
 * @module
 * Reads a Gherkin feature file into flat scenarios (#4159, ADR-0685). This is the only file that
 * imports the Gherkin library: the rest of the runner knows `Scenario` and `ScenarioStep` and
 * nothing of the library's own shapes, so the library can be replaced here alone.
 *
 * The library joins a Background into each scenario, expands a Scenario Outline into one
 * scenario per Examples row and hands tags down from Feature, Rule and Examples. It also lets
 * through lines that no scenario would run, so each line is accounted for in `claims.ts` and a
 * file with one that is not is refused. A scenario with no `Then` of its own is refused too, since
 * it would promise nothing. How many `When`s it has is the writer's choice.
 */
import {
  AstBuilder,
  compile,
  dialects,
  GherkinClassicTokenMatcher,
  Parser,
} from "@cucumber/gherkin";
import { FormatError } from "@notorious/validation/errors";
import { firstUnclaimed, type TakenBy } from "./claims.ts";

/**
 * What was wrong with a scenario, a step or a selection. The runner's tests and its readers tell
 * the refusals apart by this word.
 */
export type ScenarioProblem =
  | "scenario.invalid"
  | "scenario.step.undefined"
  | "scenario.step.ambiguous"
  | "scenario.step.duplicate"
  | "scenario.step.failed"
  | "scenario.step.needs-window"
  | "scenario.selection.empty"
  | "scenario.tag.unsupported";

/**
 * A scenario that cannot run or did not hold, naming which `problem` it is. A scenario is never
 * skipped quietly: each of these fails the run.
 */
export class ScenarioError extends FormatError {
  readonly problem: ScenarioProblem;

  /**
   * Makes the failure with its problem, its words and what it was raised for, if anything.
   */
  constructor(problem: ScenarioProblem, message: string, cause?: unknown) {
    super(cause === undefined ? { message } : { message, cause });
    this.name = "ScenarioError";
    this.problem = problem;
  }
}

/**
 * One step of a scenario. `And` and `But` carry the keyword of the step before them.
 */
export interface ScenarioStep {
  readonly keyword: "Given" | "When" | "Then";
  readonly text: string;
  readonly line: number;
  readonly table?: readonly (readonly string[])[];
  readonly quoted?: string;
}

/**
 * One scenario, ready to run: its Background steps come first, an Outline is one scenario per
 * Examples row, and `tags` (each with its `@`) include those of the Feature, Rule and Examples.
 * `path` is relative to the repository with forward slashes, and `rule` is the name of the Rule the
 * scenario is under, or null.
 */
export interface Scenario {
  readonly feature: string;
  readonly rule: string | null;
  readonly name: string;
  readonly path: string;
  readonly line: number;
  readonly tags: readonly string[];
  readonly steps: readonly ScenarioStep[];
}

/**
 * The longest feature file read, in characters: far above any written by hand.
 */
export const MAX_FEATURE_CHARS = 1_048_576;

/**
 * The keyword each kind of step is run as, by the library's name for the kind.
 */
const KEYWORDS: ReadonlyMap<string, ScenarioStep["keyword"]> = new Map([
  ["Context", "Given"],
  ["Action", "When"],
  ["Outcome", "Then"],
]);

/**
 * What the library reads a file into.
 */
export type FeatureDocument = ReturnType<Parser<unknown>["parse"]>;

/**
 * A scenario as the library compiles it, one for each Examples row of an Outline.
 */
export type Compiled = ReturnType<typeof compile>[number];

/**
 * The Feature of a file, with all that stands under it.
 */
export type FeatureNode = NonNullable<FeatureDocument["feature"]>;

/**
 * The keywords of a language.
 */
export type KeywordWords = (typeof dialects)[string];
type Child = Omit<FeatureNode["children"][number], "rule">;

/**
 * The longest part of a refused line that is said back, in characters.
 */
const SAID_CHARS = 80;

/**
 * Every Background and scenario of `feature`, those in its Rules included.
 */
function childrenOf(feature: FeatureNode | undefined): Child[] {
  return (feature?.children ?? []).flatMap((child) =>
    child.rule === undefined ? [child] : child.rule.children
  );
}

/**
 * The line each step, scenario and Examples row of `document` is on, by the library's id for it.
 */
function linesOf(document: FeatureDocument): Map<string, number> {
  const lines = new Map<string, number>();
  const keep = (node: { readonly id: string; readonly location: { readonly line: number } }) =>
    lines.set(node.id, node.location.line);
  for (const child of childrenOf(document.feature)) {
    for (const step of child.background?.steps ?? []) keep(step);
    if (child.scenario === undefined) continue;
    keep(child.scenario);
    for (const step of child.scenario.steps) keep(step);
    for (const examples of child.scenario.examples) examples.tableBody.forEach(keep);
  }
  return lines;
}

/**
 * The library's ids of the steps `document`'s Backgrounds hold, which are joined into scenarios
 * and are not a scenario's own.
 */
function backgroundStepsOf(document: FeatureDocument): Set<string> {
  return new Set(
    childrenOf(document.feature).flatMap((child) =>
      (child.background?.steps ?? []).map((step) => step.id)
    ),
  );
}

/**
 * The name of the Rule each scenario of `document` under one is in, by the library's id for it.
 */
function rulesOf(document: FeatureDocument): Map<string, string> {
  const rules = new Map<string, string>();
  for (const { rule } of document.feature?.children ?? []) {
    for (const { scenario } of rule?.children ?? []) {
      if (rule !== undefined && scenario !== undefined) rules.set(scenario.id, rule.name);
    }
  }
  return rules;
}

/**
 * Refuses `document`, read from `text` and compiled, when nothing would run or use a line of it.
 */
function refuseUnclaimed(
  document: FeatureDocument,
  compiled: readonly Compiled[],
  text: string,
  place: string,
  takenBy: TakenBy,
): void {
  const words = dialects[document.feature?.language ?? "en"];
  if (words === undefined) throw new ScenarioError("scenario.invalid", `${place} has no language`);
  const lost = firstUnclaimed({ document, compiled, text, words, takenBy });
  if (lost === null) return;
  const said = lost.words.length > SAID_CHARS
    ? `${lost.words.slice(0, SAID_CHARS)}...`
    : lost.words;
  throw new ScenarioError(
    lost.tag ? "scenario.tag.unsupported" : "scenario.invalid",
    `${place}:${lost.line} "${said}" ${lost.why}`,
  );
}

/**
 * The line of the node `id` names, which the library always gives; one it did not is a fault in
 * the reading, and is said so.
 */
function lineOf(lines: Map<string, number>, id: string | undefined, where: string): number {
  const line = id === undefined ? undefined : lines.get(id);
  if (line === undefined) {
    throw new ScenarioError("scenario.invalid", `${where}: the parser gave a step no line`);
  }
  return line;
}

/**
 * One compiled step as the runner knows it. A step that starts with `*`, whose keyword says
 * nothing of what it is, is refused.
 */
function stepOf(
  step: Compiled["steps"][number],
  lines: Map<string, number>,
  where: string,
): ScenarioStep {
  const line = lineOf(lines, step.astNodeIds[0], where);
  const kind: string | undefined = step.type;
  const keyword = kind === undefined ? undefined : KEYWORDS.get(kind);
  if (keyword === undefined) {
    throw new ScenarioError(
      "scenario.invalid",
      `${where}:${line} "${step.text}" must start with Given, When or Then`,
    );
  }
  const table = step.argument?.dataTable?.rows.map((row) => row.cells.map((cell) => cell.value));
  const quoted = step.argument?.docString?.content;
  return {
    keyword,
    text: step.text,
    line,
    ...(table === undefined ? {} : { table }),
    ...(quoted === undefined ? {} : { quoted }),
  };
}

/**
 * One compiled scenario as the runner knows it, refused unless it has steps and at least one
 * `Then` that is its own and not one of the steps `shared` by a Background: a scenario that
 * checks nothing of its own promises nothing.
 */
function scenarioOf(
  compiled: Compiled,
  place: Pick<Scenario, "feature" | "rule" | "path">,
  lines: Map<string, number>,
  shared: ReadonlySet<string>,
): Scenario {
  const { path } = place;
  const line = lineOf(lines, compiled.astNodeIds.at(-1), path);
  const steps = compiled.steps.map((step) => stepOf(step, lines, path));
  const checks = compiled.steps.some((step, index) =>
    steps[index]?.keyword === "Then" && !step.astNodeIds.some((id) => shared.has(id))
  );
  if (!checks) {
    throw new ScenarioError(
      "scenario.invalid",
      `${path}:${line} "${compiled.name}" has no Then of its own: a scenario says what is true ` +
        "afterwards. Check the spelling of each keyword.",
    );
  }
  return {
    ...place,
    name: compiled.name,
    line,
    tags: compiled.tags.map((tag) => tag.name),
    steps,
  };
}

/**
 * Reads the feature file `text`, found at `path`, into its scenarios. `takenBy` says what each step
 * takes under it. Throws `ScenarioError` `scenario.invalid` for a file that is not Gherkin, a file
 * with no scenario, a line that nothing would run or use, and a scenario with no `Then` of its own;
 * and `scenario.tag.unsupported` for a tag the runner does not honor.
 */
export function parseFeature(text: string, path: string, takenBy: TakenBy): Scenario[] {
  const place = path.replaceAll("\\", "/");
  if (text.length > MAX_FEATURE_CHARS) {
    throw new ScenarioError(
      "scenario.invalid",
      `${place} is longer than ${MAX_FEATURE_CHARS} characters`,
    );
  }
  // The library numbers what it reads; the numbers only join a step to its line.
  let next = 0;
  const newId = () => String(next++);
  let document: FeatureDocument;
  let compiled: readonly Compiled[];
  try {
    document = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(text);
    compiled = compile(document, place, newId);
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    throw new ScenarioError("scenario.invalid", `${place} is not a feature file: ${said}`, error);
  }
  refuseUnclaimed(document, compiled, text, place, takenBy);
  // A file with nothing to run is a mistake, never a pass.
  if (compiled.length === 0) {
    throw new ScenarioError("scenario.invalid", `${place} has no scenario`);
  }
  const lines = linesOf(document);
  const shared = backgroundStepsOf(document);
  const feature = document.feature?.name ?? "";
  const rules = rulesOf(document);
  return compiled.map((scenario) => {
    const rule = rules.get(scenario.astNodeIds[0] ?? "") ?? null;
    return scenarioOf(scenario, { feature, rule, path: place }, lines, shared);
  });
}
