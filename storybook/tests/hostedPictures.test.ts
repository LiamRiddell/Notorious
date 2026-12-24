/**
 * @module
 * The picture compare on a hosted runner (ADR-0663): a picture that differs is counted and never
 * taken again or failed, a story that did not pass is opened once more on a fresh page and fails only if
 * it fails again, and a crash, an unreadable baseline, a picture of another size and a run cut short
 * by its time limit still fail. Hostile: prototype names as picture names, empty runs.
 */
import { assert, assertEquals } from "@std/assert";
import {
  captureWithRetries,
  hostedDifferenceLines,
  keepOptionsFor,
  onlyDiffers,
  retriesStory,
  runFailed,
  type RunResult,
  type ShotReport,
} from "../scripts/screenshots.ts";
import { UNREACHED_PHASE } from "../scripts/timeLimit.ts";
import { storyUrl } from "../scripts/storyPages.ts";
import { storyAnswer } from "./storyAnswer.ts";
import type { ComparisonResult } from "../scripts/imageComparison.ts";

const matching: ComparisonResult = {
  matches: true,
  sameSize: true,
  differentPixels: 0,
  differentShare: 0,
  changedTile: undefined,
};
const differing = (pixels: number, sameSize = true): ComparisonResult => ({
  ...matching,
  matches: false,
  sameSize,
  differentPixels: pixels,
  differentShare: pixels / 1_024_000,
});
const report = (
  name: string,
  comparison: ShotReport["comparison"],
  phase = "finished",
): ShotReport => ({ name, phase, comparison });
const result = (reports: ShotReport[]): RunResult => ({
  reports,
  screenshots: undefined,
  baselines: undefined,
  update: false,
});

/**
 * A page that opens every address and draws a one byte picture, recording the story ids opened.
 */
function recordingContext(opened: string[]) {
  const page = {
    goto: (url: string) => {
      opened.push(new URL(url).searchParams.get("id") ?? "");
      return Promise.resolve();
    },
    waitForFunction: () => Promise.resolve(),
    evaluate: <Result>(script: string) => Promise.resolve<Result>(JSON.parse(storyAnswer(script))),
    screenshot: () => Promise.resolve(new Uint8Array([1])),
    mouse: {
      move: () => Promise.resolve(),
      down: () => Promise.resolve(),
      up: () => Promise.resolve(),
      wheel: () => Promise.resolve(),
    },
    keyboard: { down: () => Promise.resolve(), up: () => Promise.resolve() },
    on: () => {},
    close: () => Promise.resolve(),
  };
  return { newPage: () => Promise.resolve(page) };
}

Deno.test("hosted: a difference of the right size is reported and does not fail the run", () => {
  const reports = [
    report("a--one.light.png", differing(9_000)),
    report("b--two.dark.png", matching),
  ];
  assertEquals(runFailed(result(reports)), true);
  assertEquals(runFailed(result(reports), true), false);
  assertEquals(onlyDiffers(reports[0] ?? report("x", undefined)), true);
  assertEquals(onlyDiffers(reports[1] ?? report("x", undefined)), false);
});

Deno.test("hosted: a story that did not pass, an unreadable baseline, another size and a time limit still fail", () => {
  for (
    const failing of [
      report("a--one.light.png", matching, "errored"),
      report("a--one.light.png", differing(5), "crashed"),
      report("a--one.light.png", "unreadable"),
      report("a--one.light.png", differing(5, false)),
      report("a--one.light.png", undefined, UNREACHED_PHASE),
    ]
  ) {
    assertEquals(runFailed(result([failing]), true), true, JSON.stringify(failing));
  }
  // One real failure among many differences fails the run.
  const many = [...Array(50)].map((_, index) => report(`s--${index}.light.png`, differing(100)));
  assertEquals(runFailed(result(many), true), false);
  assertEquals(
    runFailed(result([...many, report("t--x.light.png", matching, "errored")]), true),
    true,
  );
});

Deno.test("hosted: a stale baseline still fails the run, and no picture or an empty run is no failure by itself", () => {
  const stale: RunResult = {
    ...result([]),
    baselines: { stale: ["gone.light.png"], foreign: [] },
  };
  assertEquals(runFailed(stale, true), true);
  assertEquals(runFailed(result([]), true), false);
  assertEquals(hostedDifferenceLines([]), []);
});

Deno.test("hosted: the difference lines count the pictures, name the largest ten and say who gates them", () => {
  const reports = [
    ...[...Array(12)].map((_, index) => report(`s--${index}.light.png`, differing(index + 1))),
    report("ok--one.light.png", matching),
  ];
  const lines = hostedDifferenceLines(reports);
  assert(lines[0]?.startsWith("12 of 13 pictures differ"), lines[0]);
  assert(lines[0]?.includes("(92.3%)"));
  assert(lines[0]?.includes("ADR-0663"));
  assertEquals(lines.length, 11);
  assert(lines[1]?.includes("s--11.light.png"));
  assert(!lines.join("\n").includes("s--0.light.png"));
});

Deno.test("hosted: only a story that did not pass is opened again, once", () => {
  assertEquals(retriesStory(report("a.light.png", differing(9)), 1), false);
  assertEquals(retriesStory(report("a.light.png", matching), 1), false);
  assertEquals(retriesStory(report("a.light.png", matching, "errored"), 1), true);
  assertEquals(retriesStory(report("a.light.png", matching, "errored"), 2), false);
  assertEquals(retriesStory(report("a.light.png", matching, UNREACHED_PHASE), 1), false);
  for (const name of ["__proto__", "constructor", "toString"]) {
    assertEquals(retriesStory(report(name, differing(1)), 1), false, name);
  }
});

Deno.test("hosted: a differing picture is opened once, a failed story twice, and an off hosted run as before", async () => {
  // The keep function answers by the story's name: one differs, one fails its play, one is fine.
  const ids = ["differs--one", "fails--two", "passes--three"];
  for (const hosted of [true, false]) {
    const opened: string[] = [];
    const reports = await captureWithRetries(
      recordingContext(opened),
      ids,
      (id) => `${id}.light.png`,
      (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
      (name) =>
        Promise.resolve(
          name.startsWith("differs")
            ? report(name, differing(500))
            : name.startsWith("fails")
            ? report(name, matching, "errored")
            : report(name, matching),
        ),
      undefined,
      undefined,
      undefined,
      hosted,
    );
    const times = (id: string) => opened.filter((each) => each === id).length;
    assertEquals(times("differs--one"), hosted ? 1 : 3);
    assertEquals(times("fails--two"), hosted ? 2 : 1);
    assertEquals(times("passes--three"), 1);
    assertEquals(reports.length, 3);
    assertEquals(reports[1]?.tries, hosted ? 2 : undefined);
  }
});

Deno.test("hosted: the compare options carry the hosted setting, and --update never does", () => {
  const unsteady = new Set<string>();
  assertEquals(keepOptionsFor(false, true, unsteady, {}, true).hosted, true);
  assertEquals(keepOptionsFor(false, true, unsteady, {}).hosted, undefined);
  assertEquals(keepOptionsFor(true, true, unsteady, {}, true).hosted, undefined);
});
