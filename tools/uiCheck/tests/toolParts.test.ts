/**
 * @module
 * Tests of the tool's parts outside the rules: the command line, the report and its comparison,
 * the workbench's history numbering and build inputs, the proof's operator table and path matching,
 * and the shown part of a truncated text.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { parseCommandLine, pathFromCommandLine } from "../main.ts";
import { compareReports, countsByRule } from "../core/report.ts";
import type { Finding } from "../core/findings.ts";
import { nextRunNumber } from "../workbench/workbenchHistory.ts";
import { entrySource, surfaceTailwindInput } from "../workbench/buildWorkbench.ts";
import { OPERATOR_RULES, pathsMeet } from "../proof/mutationRun.ts";
import { RULE_CATALOG } from "../core/rules/ruleSet.ts";
import { DEFAULT_CONFIGURATION } from "../core/config.ts";
import { shownTextOf, TEXT_OVERLAPS } from "../core/rules/placement.ts";
import { pointerTargets } from "../core/interaction.ts";
import { ArgumentError } from "../core/validation.ts";
import { elementOf, snapshotOf, TEST_PLACE } from "./snapshotFixtures.ts";

/**
 * A finding with the rule, severity and path given and quiet defaults for the rest.
 */
function findingOf(rule: string, severity: "error" | "warning", path: string): Finding {
  return {
    rule,
    category: "fit",
    severity,
    path,
    message: `${rule} at ${path}`,
    hint: "",
    variant: "light",
    target: "test",
  };
}

Deno.test("parseCommandLine reads switches, flags and the default variants", () => {
  const options = parseCommandLine(
    ["--workbench", "trial", "--pictures-only", "--most", "3"],
    "C:/started",
  );
  assertEquals(options.workbench, pathFromCommandLine("trial", "C:/started"));
  assertEquals(options.picturesOnly, true);
  assertEquals(options.probes, true);
  assertEquals(options.most, 3);
  // The mirrored variant is off unless named: right-to-left is deferred (ADR-0577).
  assertEquals(options.variants, ["light", "long-text", "dark", "narrow"]);
  assertEquals(
    parseCommandLine(["--variants", "light,mirrored"], undefined).variants,
    ["light", "mirrored"],
  );
  assertEquals(parseCommandLine(["--variants", "light,,dark", "--no-probes"], undefined).variants, [
    "light",
    "dark",
  ]);
  assertEquals(parseCommandLine(["--no-probes"], undefined).probes, false);
});

Deno.test("parseCommandLine refuses unknown switches, missing values and bad counts", () => {
  assertThrows(() => parseCommandLine(["--constructor", "x"], undefined), ArgumentError);
  assertThrows(() => parseCommandLine(["--workbench"], undefined), ArgumentError);
  assertThrows(() => parseCommandLine(["--most", "0"], undefined), ArgumentError);
  assertThrows(() => parseCommandLine(["--most", "2.5"], undefined), ArgumentError);
  assertThrows(() => parseCommandLine(["--most", "many"], undefined), ArgumentError);
});

Deno.test("pathFromCommandLine reads a relative path against the starting folder only", () => {
  assertEquals(pathFromCommandLine("trial", undefined), "trial");
  assert(pathFromCommandLine("trial", Deno.cwd()).endsWith("trial"));
  assert(pathFromCommandLine("trial", Deno.cwd()).length > "trial".length);
  const absolute = Deno.cwd();
  assertEquals(pathFromCommandLine(absolute, "C:/elsewhere"), absolute);
});

Deno.test("countsByRule counts errors and warnings per rule", () => {
  const counts = countsByRule([
    findingOf("covered", "error", "a"),
    findingOf("covered", "warning", "b"),
    findingOf("__proto__", "error", "c"),
  ]);
  assertEquals(counts.get("covered"), { errors: 1, warnings: 1 });
  assertEquals(counts.get("__proto__"), { errors: 1, warnings: 0 });
  assertEquals(countsByRule([]).size, 0);
});

Deno.test("compareReports counts fixed, added and remaining errors and calls fewer better", () => {
  const before = [findingOf("covered", "error", "a"), findingOf("no-name", "error", "b")];
  const after = [findingOf("covered", "error", "a"), findingOf("target-size", "warning", "c")];
  assertEquals(compareReports(before, after), { fixed: 1, added: 0, remaining: 1, better: true });
  const worse = [...before, findingOf("covered", "error", "z")];
  assertEquals(compareReports(before, worse).better, false);
  assertEquals(compareReports(before, worse).added, 1);
  // A swap of one error for another is no better.
  const swapped = [findingOf("covered", "error", "a"), findingOf("no-name", "error", "x")];
  assertEquals(compareReports(before, swapped), {
    fixed: 1,
    added: 1,
    remaining: 1,
    better: false,
  });
  assertEquals(compareReports([], []).better, false);
});

Deno.test("nextRunNumber follows the highest kept run and ignores other names", () => {
  assertEquals(nextRunNumber([]), 1);
  assertEquals(nextRunNumber(["01.surface.tsx", "01.report.json", "02.surface.tsx"]), 3);
  assertEquals(nextRunNumber(["notes.txt", "x01.surface.tsx", "..surface.tsx"]), 1);
  assertEquals(nextRunNumber(["10.report.json", "9.report.json"]), 11);
  assertEquals(nextRunNumber(["123456789.report.json"]), 1);
});

Deno.test("entrySource imports the surface's states and starts the workbench", () => {
  const source = entrySource(Deno.cwd());
  assert(source.includes('import { STATES } from "../surface.tsx";'));
  assert(source.includes("startWorkbench(STATES);"));
  assert(!source.includes("\\"));
});

Deno.test("surfaceTailwindInput takes the surface folder and the layout parts as its sources", () => {
  const input = surfaceTailwindInput("C:\\trials\\one");
  assert(input.includes('@source "C:/trials/one/*.tsx";'));
  assert(input.includes("layout.tsx"));
  const sources = input.split("\n").filter((line) => line.startsWith("@source "));
  assertEquals(sources.length, 2);
});

Deno.test("every operator names a rule the check has", () => {
  const rules = new Set(RULE_CATALOG.map((entry) => entry.id));
  for (const check of DEFAULT_CONFIGURATION.tokenChecks) rules.add(check.rule);
  for (const [operator, rule] of Object.entries(OPERATOR_RULES)) {
    assert(rules.has(rule), `${operator} names ${rule}, which no rule reports`);
  }
});

Deno.test("pathsMeet matches the same element and one inside the other only", () => {
  assert(pathsMeet("div > button", "div > button"));
  assert(pathsMeet("div > button > span", "div > button"));
  assert(pathsMeet("div", "div > button"));
  assert(!pathsMeet("div > button", "div > buttonish"));
  assert(!pathsMeet("div > a", "div > b"));
});

Deno.test("a truncated text shows only its part inside the box that hides overflow", () => {
  const name = elementOf(0, {
    ownText: "Weekly planning board",
    rect: { x: 0, y: 0, w: 100, h: 18 },
    textRect: { x: 0, y: 0, w: 300, h: 18 },
    style: { overflowX: "hidden" },
  });
  assertEquals(shownTextOf(snapshotOf([name]), name), { x: 0, y: 0, w: 100, h: 18 });
  // The button after the ellipsis does not overlap the name, though the name's laid out text runs
  // under it.
  const button = elementOf(1, { ownText: "Copy", textRect: { x: 120, y: 0, w: 60, h: 18 } });
  const found = TEXT_OVERLAPS.check(snapshotOf([name, button]), TEST_PLACE, DEFAULT_CONFIGURATION);
  assertEquals(found.length, 0);
  const plain = elementOf(2, { ownText: "Notes" });
  assertEquals(shownTextOf(snapshotOf([plain]), plain), null);
});

Deno.test("a text cut by a scrolling list further out shows only the part inside the list (#3602)", () => {
  const list = elementOf(0, { rect: { x: 0, y: 0, w: 200, h: 100 }, style: { overflowY: "auto" } });
  // A row's label hides its own overflow and sticks out of the list's bottom edge.
  const label = elementOf(1, {
    parent: 0,
    ownText: "Project 8",
    rect: { x: 10, y: 90, w: 150, h: 20 },
    textRect: { x: 10, y: 92, w: 60, h: 17 },
    style: { overflowX: "hidden" },
  });
  const snapshot = snapshotOf([list, label]);
  assertEquals(shownTextOf(snapshot, label), { x: 10, y: 92, w: 60, h: 8 });
  // The foot's text, below the list, does not overlap what the list cut away; a text that is
  // inside the list still does.
  const foot = elementOf(2, { ownText: "Settings", textRect: { x: 10, y: 104, w: 60, h: 17 } });
  const apart = TEXT_OVERLAPS.check(
    snapshotOf([list, label, foot]),
    TEST_PLACE,
    DEFAULT_CONFIGURATION,
  );
  assertEquals(apart.length, 0);
  const inside = elementOf(2, { ownText: "Count", textRect: { x: 10, y: 95, w: 40, h: 5 } });
  const meets = TEXT_OVERLAPS.check(
    snapshotOf([list, label, inside]),
    TEST_PLACE,
    DEFAULT_CONFIGURATION,
  );
  assertEquals(meets.length, 1);
  // A text wholly outside the list shows nothing.
  const below = elementOf(1, {
    parent: 0,
    ownText: "Project 9",
    rect: { x: 10, y: 120, w: 150, h: 20 },
    textRect: { x: 10, y: 122, w: 60, h: 17 },
    style: { overflowX: "hidden" },
  });
  assertEquals(shownTextOf(snapshotOf([list, below]), below), null);
});

Deno.test("the pointer walk leaves out a control no pointer reaches: scrolled out or under a layer (#3687)", () => {
  const button = (index: number, fields: Record<string, unknown> = {}) =>
    elementOf(index, {
      interactive: true,
      role: "button",
      name: `Row ${index}`,
      rect: { x: 10, y: 10 + index * 40, w: 150, h: 40 },
      ...fields,
    });
  const snapshot = snapshotOf([
    button(0),
    button(1, { unreachable: true }),
    button(2, { disabled: "native" }),
    button(3),
  ]);
  assertEquals(pointerTargets(snapshot, 10).map((element) => element.index), [0, 3]);
  // Only the first of the reachable ones when the walk is bounded.
  assertEquals(pointerTargets(snapshot, 1).map((element) => element.index), [0]);
  assertEquals(pointerTargets(snapshotOf([]), 10), []);
});
