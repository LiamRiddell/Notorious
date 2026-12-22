/// <reference lib="dom" />
/**
 * @module
 * The measurement harness's fixture story and its plays (fiveStars 05): an island and a control
 * drawn from kit tokens, and plays that run the harness's own page reading and comparison on it
 * against `storybook/measure/targets/fixture.json`. One checks every row passes; the other moves
 * every expected value and checks every row then fails with the value it measured, so a harness
 * that passes everything is caught.
 */
import type { ReactNode } from "react";
import { themeOf } from "../configuration/theme.ts";
import { verdictOf } from "../measure/comparison.ts";
import { questionOf, readInPage } from "../measure/pageReading.ts";
import { readTargets, type TargetFile, type TargetRow } from "../measure/targets.ts";
import { rowsFor } from "../measure/rows.ts";
import fixtureTargets from "../measure/targets/fixture.json" with { type: "json" };
import { expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The fixture: an island `chrome-inset` from the page's start edge holding one control.
 */
export function MeasureFixture(): ReactNode {
  return (
    <div
      data-measure="fixture-island"
      style={{
        position: "absolute",
        insetInlineStart: "var(--chrome-inset)",
        insetBlockStart: "var(--chrome-inset)",
        boxSizing: "border-box",
        width: "var(--island-size)",
        padding: "var(--island-padding)",
        borderRadius: "var(--radius-island)",
        background: "var(--tooltip)",
        color: "var(--tooltip-foreground)",
      }}
    >
      <button
        type="button"
        data-measure="fixture-control"
        aria-label="Fixture control"
        style={{
          display: "block",
          boxSizing: "border-box",
          width: "var(--island-control)",
          height: "var(--island-control)",
          borderRadius: "var(--radius-island-item)",
          fontSize: "var(--text-small-size)",
          transitionProperty: "background-color",
          transitionDuration: "var(--duration-fast)",
          border: "none",
          background: "transparent",
          color: "inherit",
        }}
      />
    </div>
  );
}

/**
 * The fixture's table, read through the harness's schema.
 */
function fixture(): TargetFile {
  return readTargets(JSON.stringify(fixtureTargets), "fixture");
}

/**
 * The rows in the theme the story is drawn in, each with its verdict on this page.
 */
async function verdicts(rows: readonly TargetRow[]) {
  await waitUntil(
    () => document.querySelector("[data-measure='fixture-island']") !== null,
    "the fixture",
  );
  await animationFrames(2);
  const readings = readInPage(rows.map(questionOf));
  return rows.map((row, index) => verdictOf(row, readings[index] ?? { found: false }));
}

/**
 * The rows that hold in the story's theme.
 */
function themedRows(file: TargetFile): TargetRow[] {
  const theme = themeOf(document.documentElement.getAttribute("data-theme"));
  return rowsFor(file, "measure-fixture--known", theme);
}

/**
 * Every row of the fixture's table passes on the fixture.
 */
export async function fixtureMeasuresAsKnown(): Promise<void> {
  const rows = themedRows(fixture());
  expectEqual(rows.length, 13, "thirteen rows hold in each theme");
  for (const verdict of await verdicts(rows)) {
    expectTrue(
      verdict.pass,
      `${verdict.row}: expected ${verdict.expect}, measured ${verdict.measured}`,
    );
  }
}

/**
 * Every row moved off its value fails, and says what it measured.
 */
export async function fixtureFailsAWrongTarget(): Promise<void> {
  // A duration is read within one frame (about 17 ms), so it moves by more than that.
  const moved = themedRows(fixture()).map((row): TargetRow =>
    typeof row.expect === "number"
      ? { ...row, expect: row.expect + (row.property === "transition-duration" ? 60 : 3) }
      : { ...row, expect: "#ff0000" }
  );
  for (const verdict of await verdicts(moved)) {
    expectTrue(!verdict.pass, `${verdict.row} fails when its target moves`);
    expectTrue(verdict.measured !== "not on the page", `${verdict.row} was found`);
  }
}
