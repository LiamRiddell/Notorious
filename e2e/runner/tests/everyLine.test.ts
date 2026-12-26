/**
 * Looks for the next line a feature file could lose (#4159, ADR-0685). Every feature file, and one
 * that uses every part of Gherkin the runner allows, is changed one line at a time and read again.
 * Each time it is refused, or what would run differs the way the change says.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { allSteps } from "../../steps/all.ts";
import type { StepBlock, TakenBy } from "../claims.ts";
import { parseFeature, type Scenario, ScenarioError } from "../gherkin.ts";
import { featureFiles, ROOT } from "../load.ts";
import { runsOf } from "../select.ts";

const EVERY_PART = `# A remark
@window
Feature: Every part
  A person reads this, and nothing runs it.

  Background:
    Given a vault

  @both-themes
  Scenario: Plain
    Given these cups
      | name | color |
      | tall | red   |
    When the label says
      """
      Hot
        # not a remark
      """
    Then a cup is on the table
    But no cup is broken

  Scenario: Two in a row
    When I fill the cup
    And I drink it
    Then it is empty

  Rule: Cups are washed

    Background:
      Given a sink

    Scenario Outline: Washed <how>
      Given these cups
        | name  |
        | <cup> |
      When the label says
        """
        Wash <how>
        """
      And the <cup> is washed
      Then it is clean

      @both-themes
      Examples:
        | cup  | how     |
        | tall | by hand |
        | wide | slowly  |

      Examples:
        | cup | how  |
        | old | once |
`;

const TAKEN: ReadonlyMap<string, StepBlock> = new Map([
  ["these cups", "table"],
  ["the label says", "quoted text"],
]);

/**
 * What a run is told of a scenario, but for the numbers of its lines.
 */
interface Told {
  readonly name: string;
  readonly under: readonly [rule: string | null, kind: string, opensHeld: boolean];
  readonly steps: readonly (readonly [text: string, takes: unknown])[];
}

/**
 * The steps of `scenario`, whose file has `lines`, but for the one on the line `without`. An `And` or
 * a `But` carries on from the step above it, so it goes with another once that one is taken out.
 */
function stepsLeft(scenario: Scenario, lines: readonly string[], without: number): Told["steps"] {
  let above = "";
  return scenario.steps.filter(({ line }) => line !== without).map((step) => {
    above = /^\s*(Given|When|Then) /.exec(lines[step.line - 1] ?? "")?.[1] ?? above;
    return [`${above} ${step.text}`, step.table ?? step.quoted];
  });
}

/**
 * A line no file has, so none is left out and every step is told by its own line.
 */
const NO_LINE = -1;

/**
 * What would run of `text`, or null when it is refused. A step on the line `without`, or a scenario
 * whose Examples row is there, is left out.
 */
function toldOf(text: string, takenBy: TakenBy, without = 0): Told[] | null {
  let scenarios: Scenario[];
  try {
    scenarios = parseFeature(text, "f.feature", takenBy);
    return scenarios.filter(({ line }) => line !== without).flatMap(runsOf).map((run) => ({
      name: run.name,
      under: [run.scenario.rule, run.kind, run.opensHeld],
      steps: without === 0
        ? run.scenario.steps.map((step) =>
          [`${step.keyword} ${step.text}`, step.table ?? step.quoted] as const
        )
        : stepsLeft(run.scenario, text.split(/\r?\n/), without),
    }));
  } catch (error) {
    if (error instanceof ScenarioError) return null;
    throw error;
  }
}

type LineKind = "tag" | "header" | "step" | "row" | "quotes" | "quoted" | "prose";

/**
 * What each line of `lines` is, or null for an empty one. A remark is prose: nothing runs it.
 */
function kindsOf(lines: readonly string[]): (LineKind | null)[] {
  let inside = false;
  return lines.map((raw) => {
    const line = raw.trim();
    if (line === '"""') {
      inside = !inside;
      return "quotes";
    }
    if (inside) return "quoted";
    if (line === "") return null;
    if (line.startsWith("@")) return "tag";
    if (line.startsWith("|")) return "row";
    if (/^(Given|When|Then|And|But) /.test(line)) return "step";
    return /^(Feature|Rule|Background|Scenario|Scenario Outline|Examples):/.test(line)
      ? "header"
      : "prose";
  });
}

interface At {
  readonly lines: readonly string[];
  readonly index: number;
  readonly line: string;
  readonly kind: LineKind;
}

/**
 * Each change, as the lines that stand in the place of the one at `At`, or null where there is
 * nothing of the kind to change.
 */
const CHANGES: Readonly<Record<string, (at: At) => string[] | null>> = {
  "misspell its keyword": ({ line, kind }) => {
    if (kind === "tag") return [`${line}x`];
    if (kind === "quotes") return [line.replace('"', "")];
    if (kind !== "header" && kind !== "step") return null;
    return [line.replace(/(\w)(\w)/, "$2$1")];
  },
  "take its colon out": ({ line, kind }) => kind === "header" ? [line.replace(":", "")] : null,
  // Nothing runs prose, so nothing that runs can tell it is gone.
  "take the line out": ({ kind }) => kind === "prose" ? null : [],
  "put a table under it": ({ line, kind }) => [
    line,
    kind === "row" ? line.replace(/[^|\s]+( [^|\s]+)*/g, "probe") : "| probe |",
  ],
  "put a quoted text under it": ({ line }) => [line, '"""', "probe", '"""'],
  "put an unknown tag above it": ({ line }) => ["@probe", line],
};

/**
 * `lines` with one column more in the table that starts at `index`.
 */
function widened(lines: readonly string[], index: number): string[] {
  const after = lines.findIndex((line, at) => at > index && !line.trim().startsWith("|"));
  const end = after === -1 ? lines.length : after;
  return lines.map((line, at) => at >= index && at < end ? `${line} probe |` : line);
}

/**
 * Checks that `after` differs from `before` the way `change` says, for the line at `at`.
 */
function assertAsSaid(
  change: string,
  at: At,
  before: Told[],
  after: Told[],
  takenBy: TakenBy,
): void {
  const said = `${change}, line ${at.index + 1}: ${at.line.trim()}`;
  assert(JSON.stringify(after) !== JSON.stringify(before), `Read the same as before. ${said}`);
  // A scenario that lost its last Then promises nothing: it is refused, never read.
  const promises = ({ steps }: Told) => steps.some(([text]) => text.startsWith("Then "));
  assert(after.every(promises), `Read with no Then. ${said}`);
  const namesOf = (told: Told[]) => told.map(({ name, steps }) => [name, steps.map(([t]) => t)]);
  // What goes under the first quotes is part of the text, as is every line up to the last.
  if (at.kind === "quoted" || at.kind === "quotes") {
    return assertEquals(namesOf(after), namesOf(before), said);
  }
  const removed = change === "take the line out";
  // The step takes a table, so its table has a row more.
  if (at.kind === "step" && !removed) {
    assert(change === "put a table under it", `Read. ${said}`);
    return assertEquals(namesOf(after), namesOf(before), said);
  }
  assert(removed || (change === "put a table under it" && at.kind === "row"), `Read. ${said}`);
  if (!removed) return;
  if (at.kind === "tag") {
    const plain = (told: Told[]) => new Set(told.map((run) => JSON.stringify(run.steps)));
    return assertEquals(plain(after), plain(before), said);
  }
  if (at.kind === "header") {
    // The scenario is gone, its steps with the one above it, or the scenarios lose their Rule.
    const headers = (told: Told[]) => new Set(told.map(({ name, under }) => `${under[0]} ${name}`));
    assert(headers(before).difference(headers(after)).size > 0, said);
    return;
  }
  const without = toldOf(at.lines.join("\n"), takenBy, at.index + 1);
  // A row of a step's own table takes nothing out but itself.
  const same = JSON.stringify(without) === JSON.stringify(before);
  if (same) assertEquals(namesOf(after), namesOf(before), said);
  else assertEquals(after, without, said);
}

/**
 * Changes `text` one line at a time, and says how many changed files were refused and how many
 * were read.
 */
function changeEveryLine(text: string, takenBy: TakenBy): { refused: number; read: number } {
  const lines = text.split(/\r?\n/);
  const before = toldOf(text, takenBy);
  assert(before !== null && before.length > 0);
  // What each step is told as is held to the file's own lines first, with no line taken out.
  assertEquals(
    before,
    toldOf(text, takenBy, NO_LINE),
    "A step is told as another kind than its line",
  );
  const kinds = kindsOf(lines);
  const count = { refused: 0, read: 0 };
  for (const [index, line] of lines.entries()) {
    const kind = kinds[index];
    if (kind === undefined || kind === null) continue;
    const at: At = { lines, index, line, kind };
    for (const [change, changed] of Object.entries(CHANGES)) {
      const now = changed(at);
      if (now === null) continue;
      const after = toldOf(lines.toSpliced(index, 1, ...now).join("\n"), takenBy);
      count[after === null ? "refused" : "read"]++;
      if (after !== null) assertAsSaid(change, at, before, after, takenBy);
    }
    if (line.trim() !== "Examples:") continue;
    const wide = toldOf(widened(lines, index + 1).join("\n"), takenBy);
    assertEquals(wide, null, `An unused column was read, line ${index + 2}`);
    count.refused++;
  }
  return count;
}

Deno.test("every line: no change to a file that uses every part of Gherkin goes unseen", () => {
  const taken: TakenBy = (text) => TAKEN.get(text) ?? null;
  const count = changeEveryLine(EVERY_PART, taken);
  // The 37 change a row, a quoted text, a step whose scenario still has a Then, a theme, a header
  // whose steps join the scenario above or where the Examples end. One more is a change that is no
  // longer refused: look at it before this number is touched.
  assertEquals(count, { refused: 173, read: 37 });
});

Deno.test("every line: no change to a feature file in the repository goes unseen", async () => {
  const { takenBy } = allSteps();
  for (const file of await featureFiles(join(ROOT, "e2e", "scenarios"))) {
    const count = changeEveryLine(await Deno.readTextFile(file), takenBy);
    assert(count.refused > 0, file);
  }
});
