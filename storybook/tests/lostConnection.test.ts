/**
 * @module
 * Story files a lost browser connection stopped (storyRetry.ts and interactionTests.ts, #4008): the
 * run reads which files never ran because the browser behind them went, from the shape the public
 * CI showed on 2026-12-22 (four story files, one unhandled "Browser connection was closed" error),
 * runs those files once more and says so, and never takes a real failure for a lost connection.
 * Hostile: causes that loop, are too deep or are not errors, and prototype names as messages.
 */
import { assert, assertEquals } from "@std/assert";
import {
  type GroupResult,
  hostedWatch,
  type ProjectPlan,
  runGroup,
  runLostFilesAgain,
  type RunPackages,
  type VitestRun,
} from "../scripts/interactionTests.ts";
import {
  connectionClosed,
  failedTasks,
  filesBesides,
  filesLostWithConnection,
  lostFilesLine,
  recoveredFilesLine,
} from "../scripts/storyRetry.ts";
import { reportFiles } from "./vitestReporting.ts";

const ROOT = "D:/a/Notorious/Notorious/packages/app/stories";
const LOST = ["connectFrame", "pictureText", "toolbarKeyboardOnly", "selectAll"].map((name) =>
  `${ROOT}/${name}.stories.tsx`
);

/**
 * The error Vitest reports for a file whose import found no page to answer it.
 */
function importFailed(path: string): Record<string, unknown> {
  return {
    message: `Failed to import test file ${path}`,
    cause: {
      message: `Failed to fetch dynamically imported module: http://127.0.0.1:63315/@fs/${path}`,
    },
  };
}

/**
 * The unhandled error Vitest reports for a file cut off by a closed connection.
 */
function runCutOff(path: string): Record<string, unknown> {
  return {
    message: `Failed to run the test ${path}.`,
    cause: {
      message: "[vitest] Browser connection was closed while running tests. Was the page closed?",
      cause: { message: '[birpc] rpc is closed, cannot call "createTesters"' },
      code: "VITEST_BROWSER_CONNECTION_CLOSED",
    },
  };
}

/**
 * A story file of Vitest's shape: failed on its own with `errors`, or holding tests.
 */
function file(path: string, tests: readonly [string, string][], errors: unknown[] = []) {
  return {
    filepath: path,
    tasks: tests.map(([name, state]) => ({ type: "test", name, result: { state } })),
    result: {
      state: errors.length > 0 || tests.some(([, state]) => state === "fail") ? "fail" : "pass",
      errors,
    },
  };
}

/**
 * The files and unhandled errors of the run the public CI showed: three files whose import failed,
 * a fourth cut off by the closed connection, and a file that ran.
 */
function lostRun(): { files: unknown[]; unhandled: unknown[] } {
  return {
    files: [
      file(`${ROOT}/checklist.stories.tsx`, [["Slash rows", "pass"], ["Rest", "pass"]]),
      file(LOST[0] ?? "", [], [importFailed(LOST[0] ?? "")]),
      file(LOST[1] ?? "", [], [importFailed(LOST[1] ?? "")]),
      file(LOST[2] ?? "", [], [importFailed(LOST[2] ?? "")]),
      file(LOST[3] ?? "", []),
    ],
    unhandled: [runCutOff(LOST[3] ?? "")],
  };
}

const LIGHT: readonly ProjectPlan[] = [{ theme: "dark", ratio: 2 }];

/**
 * Stand-in packages: Vitest answers each call with the next of `answers`, and each call's filters
 * are recorded.
 */
function fakePackages(
  answers: readonly { files: unknown[]; unhandled: unknown[] }[],
  calls: (readonly string[])[],
): RunPackages {
  let next = 0;
  return {
    vitest: {
      startVitest(filters, options) {
        calls.push([...filters]);
        const answer = answers[Math.min(next++, answers.length - 1)] ??
          { files: [], unhandled: [] };
        reportFiles(options, answer.files);
        const run: VitestRun = {
          state: {
            // As Vitest counts: every file, suite and test that failed.
            getCountOfFailedTests: () => failedTasks(answer.files),
            getUnhandledErrors: () => answer.unhandled,
            getFiles: () => answer.files,
          },
          close: () => Promise.resolve(),
        };
        return Promise.resolve(run);
      },
    },
    plugin: { storybookTest: () => Promise.resolve([]) },
    provider: { playwright: () => ({}) },
  };
}

/**
 * The cleaning of stale browsers, which a test never does.
 */
const NO_BROWSERS = () => Promise.resolve(0);

Deno.test("the files a closed connection stopped are read from the run the public CI showed", () => {
  const { files, unhandled } = lostRun();
  assertEquals(filesLostWithConnection(files, unhandled).sort(), [...LOST].sort());
  // A file that ran is not among them, and the lost ones are left out of the failures read.
  const rest = filesBesides(files, LOST);
  assertEquals(rest.length, 1);
});

Deno.test("a group that lost files counts each once, and a second try that runs them leaves no failure", async () => {
  const { files, unhandled } = lostRun();
  const calls: (readonly string[])[] = [];
  const packages = fakePackages([
    { files, unhandled },
    { files: LOST.map((path) => file(path, [["Rest", "pass"]])), unhandled: [] },
  ], calls);
  const first = await runGroup(packages, LIGHT, [], "en");
  assertEquals([...first.lost].sort(), [...LOST].sort());
  assertEquals(first.failed, 4, "four files, each once, the unhandled error not a fifth");
  assertEquals(first.passed, 2);
  const result = await runLostFilesAgain(packages, LIGHT, first, "en", NO_BROWSERS);
  assertEquals(calls.length, 2);
  assertEquals(
    [...(calls[1] ?? [])].sort(),
    [...LOST].sort(),
    "only the lost files were run again",
  );
  assertEquals([result.failed, result.lost, result.passed], [0, [], 6]);
});

Deno.test("the watchdog a hosted runner adds hears the run, and counts no failure of its own", async () => {
  const { files, unhandled } = lostRun();
  const packages = fakePackages([
    { files, unhandled },
    { files: LOST.map((path) => file(path, [["Rest", "pass"]])), unhandled: [] },
  ], []);
  const first = await runGroup(packages, LIGHT, [], "en", undefined, hostedWatch(true));
  assertEquals([first.failed, first.silent], [4, false]);
  const again = hostedWatch(true);
  const result = await runLostFilesAgain(packages, LIGHT, first, "en", NO_BROWSERS, again);
  assertEquals([result.failed, result.silent], [0, false]);
});

Deno.test("files lost again are failures, and they are run again once and no more", async () => {
  const { files, unhandled } = lostRun();
  const calls: (readonly string[])[] = [];
  const packages = fakePackages([{ files, unhandled }], calls);
  const first = await runGroup(packages, LIGHT, [], "en");
  const result = await runLostFilesAgain(packages, LIGHT, first, "en", NO_BROWSERS);
  assertEquals(calls.length, 2);
  assertEquals(result.failed, 4 + 0, "the same four files, lost again, still fail");
  assertEquals(result.lost.length, 4);
});

Deno.test("a real failure beside lost files still fails, and is not taken for a lost connection", async () => {
  const { files, unhandled } = lostRun();
  const broken = file(`${ROOT}/note.stories.tsx`, [["Typing", "fail"], ["Rest", "pass"]]);
  const calls: (readonly string[])[] = [];
  const packages = fakePackages([
    { files: [...files, broken], unhandled },
    { files: LOST.map((path) => file(path, [["Rest", "pass"]])), unhandled: [] },
  ], calls);
  const first = await runGroup(packages, LIGHT, [], "en");
  assertEquals(first.failures.map((failure) => failure.name), ["Typing"]);
  const result = await runLostFilesAgain(packages, LIGHT, first, "en", NO_BROWSERS);
  assertEquals(result.failed, 1, "only the story that failed is left");
  assertEquals(calls[1]?.includes(`${ROOT}/note.stories.tsx`), false);
});

/**
 * A story file still waiting when the run ended: Vitest was to run it and it has no result.
 */
function waiting(path: string, result?: unknown): Record<string, unknown> {
  return { filepath: path, mode: "run", tasks: [], ...(result === undefined ? {} : { result }) };
}

Deno.test("files the run never came to after the page went are run again with the lost ones", async () => {
  // The public CI's run of 2026-12-23: 8 files passed, 3 failed, 255 were left out by their tags
  // and 29 of 295 were in no count at all.
  const { files, unhandled } = lostRun();
  const never = Array.from({ length: 29 }, (_, index) => `${ROOT}/never${index}.stories.tsx`);
  const leftOut = Array.from({ length: 255 }, (_, index) => ({
    filepath: `${ROOT}/left${index}.stories.tsx`,
    mode: "skip",
    tasks: [],
  }));
  const calls: (readonly string[])[] = [];
  const wanted = [...LOST, ...never].sort();
  const packages = fakePackages([
    { files: [...files, ...leftOut, ...never.map((path) => waiting(path))], unhandled },
    { files: wanted.map((path) => file(path, [["Rest", "pass"]])), unhandled: [] },
  ], calls);
  const first = await runGroup(packages, LIGHT, [], "en");
  assertEquals([...first.lost].sort(), wanted, "a file left out by its tags is not lost");
  assertEquals(first.failed, 33);
  const result = await runLostFilesAgain(packages, LIGHT, first, "en", NO_BROWSERS);
  assertEquals([...(calls[1] ?? [])].sort(), wanted);
  assertEquals([result.failed, result.lost], [0, []]);
});

Deno.test("a file still waiting after the second try fails the run, and so does one with no closed connection", async () => {
  const path = `${ROOT}/never.stories.tsx`;
  for (const result of [undefined, { state: "run" }, { state: "queued" }, {}]) {
    const packages = fakePackages([{ files: [waiting(path, result)], unhandled: [] }], []);
    const first = await runGroup(packages, LIGHT, [], "en");
    assertEquals([first.failed, first.lost], [1, [path]]);
    const final = await runLostFilesAgain(packages, LIGHT, first, "en", NO_BROWSERS);
    assertEquals([final.failed, final.lost], [1, [path]]);
  }
});

Deno.test("Vitest's count beyond the lost files' own failures is still a failure nobody read", async () => {
  const { files, unhandled } = lostRun();
  const packages = fakePackages([{ files, unhandled }], []);
  const start = packages.vitest.startVitest;
  const hidden: RunPackages = {
    ...packages,
    vitest: {
      async startVitest(...given) {
        const run = await start(...given);
        const state = { ...run.state, getCountOfFailedTests: () => failedTasks(files) + 1 };
        return { ...run, state };
      },
    },
  };
  assertEquals((await runGroup(hidden, LIGHT, [], "en")).failed, 5);
});

Deno.test("failed tasks are counted once each, through suites, and hostile trees end", () => {
  const failed = { result: { state: "fail" } };
  assertEquals(failedTasks([]), 0);
  assertEquals(failedTasks([{ ...failed, tasks: [{ ...failed, tasks: [failed, failed] }] }]), 3);
  const loop: Record<string, unknown> = { ...failed };
  loop["tasks"] = [loop, loop];
  assertEquals(failedTasks([loop, loop]), 1);
  assertEquals(failedTasks([null, 5, "x", { tasks: "x" }, { result: "fail" }]), 0);
});

Deno.test("a file whose import cannot be fetched, with no closed connection reported, is run again once, and fails if it fails again", async () => {
  // As in the public CI: contextToolbarAdversity's import failed beside a test that timed out.
  const path = `${ROOT}/contextToolbarAdversity.stories.tsx`;
  const calls: (readonly string[])[] = [];
  const packages = fakePackages([
    { files: [file(path, [], [importFailed(path)])], unhandled: [] },
    { files: [file(path, [["Rest", "pass"]])], unhandled: [] },
  ], calls);
  const first = await runGroup(packages, LIGHT, [], "en");
  assertEquals(first.lost, [path]);
  assertEquals(first.failed, 1);
  const result = await runLostFilesAgain(packages, LIGHT, first, "en", NO_BROWSERS);
  assertEquals(calls, [[], [path]]);
  assertEquals([result.failed, result.lost], [0, []]);
  // A story file that is truly broken fails its import the second time too: the run fails.
  const broken = fakePackages(
    [{ files: [file(path, [], [importFailed(path)])], unhandled: [] }],
    [],
  );
  const again = await runGroup(broken, LIGHT, [], "en");
  const final = await runLostFilesAgain(broken, LIGHT, again, "en", NO_BROWSERS);
  assertEquals([final.failed, final.lost], [1, [path]]);
});

Deno.test("a file that failed for another reason, with no import fetch in its causes, is never run again", async () => {
  const path = `${ROOT}/other.stories.tsx`;
  const calls: (readonly string[])[] = [];
  const packages = fakePackages([{
    files: [file(path, [], [{ message: "SyntaxError: Unexpected token" }])],
    unhandled: [],
  }], calls);
  const first = await runGroup(packages, LIGHT, [], "en");
  assertEquals(first.lost, []);
  assertEquals(first.failed, 1);
  await runLostFilesAgain(packages, LIGHT, first, "en", NO_BROWSERS);
  assertEquals(calls.length, 1, "nothing was run again");
});

Deno.test("a closed connection that names no file adds no file to run again, and still fails the run", async () => {
  const unnamed = {
    message: "[vitest] Browser connection was closed",
    code: "VITEST_BROWSER_CONNECTION_CLOSED",
  };
  const calls: (readonly string[])[] = [];
  const packages = fakePackages([{
    files: [file(`${ROOT}/a.stories.tsx`, [["Rest", "pass"]])],
    unhandled: [unnamed],
  }], calls);
  const first = await runGroup(packages, LIGHT, [], "en");
  assertEquals(first.lost, []);
  assertEquals(first.failed, 1, "the unhandled error is not hidden");
});

Deno.test("the lines say which files were stopped and which ran the second time", () => {
  assert(
    lostFilesLine([LOST[0] ?? ""]).startsWith(
      "the browser connection was lost while 1 story file ran",
    ),
  );
  assert(lostFilesLine(LOST).includes("4 story files"));
  assert(lostFilesLine(LOST).includes("packages/app/stories/selectAll.stories.tsx"));
  assert(recoveredFilesLine(LOST, "stories in dark at 2x").includes("passed on a second try"));
});

Deno.test("hostile: causes that loop, run too deep or are no errors never throw and name no file", () => {
  const looping: Record<string, unknown> = { message: "Failed to run the test x.stories.tsx." };
  looping["cause"] = looping;
  assertEquals(connectionClosed(looping), false);
  let deep: Record<string, unknown> = { code: "VITEST_BROWSER_CONNECTION_CLOSED" };
  for (let level = 0; level < 20; level++) deep = { message: "wrapper", cause: deep };
  assertEquals(connectionClosed(deep), false, "a chain this long is not Vitest's");
  for (const value of [null, undefined, 7, "Browser connection was closed", [], { cause: 5 }]) {
    assertEquals(connectionClosed(value), false);
  }
  assertEquals(filesLostWithConnection([null, 5, "x", { filepath: 3 }], [looping, null, "x"]), []);
  // Prototype names are only names: the message of an error, and a path, are read as text.
  const proto = { message: "__proto__", cause: { message: "constructor" } };
  assertEquals(
    filesLostWithConnection(
      [{ filepath: "__proto__", result: { state: "fail", errors: [proto] } }],
      [runCutOff("toString")],
    ),
    ["toString"],
  );
  assertEquals(filesBesides([{ filepath: "a" }, 3, { filepath: "b" }], ["a"]), [3, {
    filepath: "b",
  }]);
});

Deno.test("a group result with nothing lost is answered as it was, and nothing is run", async () => {
  const calls: (readonly string[])[] = [];
  const packages = fakePackages([{ files: [], unhandled: [] }], calls);
  const clean: GroupResult = {
    failed: 0,
    files: 1,
    disconnected: false,
    advice: [],
    failures: [],
    passed: 3,
    unhandled: 0,
    lost: [],
    silent: false,
  };
  assertEquals(await runLostFilesAgain(packages, LIGHT, clean, "en", NO_BROWSERS), clean);
  assertEquals(calls.length, 0);
});
