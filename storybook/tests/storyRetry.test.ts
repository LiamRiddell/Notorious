/**
 * @module
 * The second try of a story on a hosted runner (storyRetry.ts, ADR-0663): which tests of a finished
 * run failed, the pattern that selects exactly one story, the words that report a story passing alone
 * and failing again, and the run that retries only where the hosted setting says so. Hostile: a task
 * tree that loops, is too deep or holds prototype names, and story names full of pattern characters.
 */
import { assert, assertEquals } from "@std/assert";
import {
  failedAfterRetries,
  type GroupResult,
  type ProjectPlan,
  runGroup,
  type RunPackages,
  type VitestRun,
} from "../scripts/interactionTests.ts";
import {
  appendToJobSummary,
  failedAgainLine,
  namePattern,
  reportRetries,
  tallyTests,
  unsteadyLine,
} from "../scripts/storyRetry.ts";
import { reportFiles } from "./vitestReporting.ts";

/**
 * A finished test of Vitest's shape.
 */
function test(name: string, state: string): Record<string, unknown> {
  return { type: "test", name, result: { state } };
}

Deno.test("the tests of a run are tallied by result, in files and suites at any depth", () => {
  const file = {
    filepath: "D:/work/packages/app/stories/note.stories.tsx",
    tasks: [
      { type: "suite", name: "Note", tasks: [test("Rest", "pass"), test("Typing", "fail")] },
      test("Loose", "pass"),
      test("Skipped", "skip"),
      { type: "test", name: "Never ran" },
    ],
  };
  const tally = tallyTests([file, {
    filepath: "D:/work/packages/app/stories/b.stories.tsx",
    tasks: [test("Failing", "fail")],
  }]);
  assertEquals(tally.passed, 2);
  assertEquals(tally.failures, [
    { file: "D:/work/packages/app/stories/note.stories.tsx", name: "Typing" },
    { file: "D:/work/packages/app/stories/b.stories.tsx", name: "Failing" },
  ]);
});

Deno.test("hostile: junk, loops, deep trees and prototype names are left out and never throw", () => {
  // Each entry is a shape a hostile or broken run could hand over; only the real failures are kept.
  const members: unknown[] = [];
  const loop: Record<string, unknown> = { type: "suite", name: "Loop", tasks: members };
  members.push(loop, test("Inside", "fail"));
  let deep: Record<string, unknown> = test("Too deep", "fail");
  for (let level = 0; level < 20; level++) deep = { type: "suite", name: "s", tasks: [deep] };
  const files: unknown[] = [
    null,
    undefined,
    42,
    "text",
    [],
    { tasks: [test("No path", "fail")] },
    { filepath: 7, tasks: [test("Bad path", "fail")] },
    { filepath: "a.tsx", tasks: "not a list" },
    { filepath: "b.tsx", tasks: [loop] },
    { filepath: "c.tsx", tasks: [deep] },
    { filepath: "d.tsx", tasks: [{ type: "test", name: 5, result: { state: "fail" } }] },
    Object.create({ filepath: "inherited.tsx", tasks: [test("Inherited", "fail")] }),
    { filepath: "e.tsx", tasks: [{ type: "test", name: "__proto__", result: { state: "fail" } }] },
  ];
  const tally = tallyTests(files);
  assertEquals(tally.failures.map((failure) => failure.file + ">" + failure.name), [
    "b.tsx>Inside",
    "e.tsx>__proto__",
  ]);
  assertEquals(tally.passed, 0);
});

Deno.test("a name pattern holds the name and nothing else, whatever characters it has", () => {
  const names = [
    "Open under the slash",
    "Board, the bar at rest",
    "Scrolling the grid held steady at a thousand boards",
    "Large board, 10,000 diagrams",
    "a.b (c) [d] {e} ^f$ g|h * + ? \\ / -",
    ".*",
    "(",
  ];
  for (const name of names) {
    const pattern = new RegExp(namePattern(name));
    assert(pattern.test(name), `${name} matches itself`);
    assert(pattern.test(`App/Slash menu ${name}`), `${name} matches under a suite`);
    assert(!pattern.test(`${name} and more`), `${name} is not a prefix`);
    assert(!pattern.test(`Another${name}`), `${name} is not a suffix of another word`);
  }
  assert(!new RegExp(namePattern(".*")).test("anything"));
});

Deno.test("the report names a story that passed alone as unsteady and one that failed again as failed", () => {
  const failure = {
    file: "D:/a/work/packages/app/stories/slashMenu.stories.tsx",
    name: "Open under the slash",
  };
  assertEquals(
    unsteadyLine({ failure, theme: "stories in light", passedAlone: true }),
    "unsteady on a hosted runner, passed alone: packages/app/stories/slashMenu.stories.tsx > Open under the slash (stories in light)",
  );
  assertEquals(
    failedAgainLine({ failure, theme: "stories in dark", passedAlone: false }),
    "failed again alone on a hosted runner: packages/app/stories/slashMenu.stories.tsx > Open under the slash (stories in dark)",
  );
});

Deno.test("reporting counts only the stories that failed again, and writes the unsteady ones to the job summary", async () => {
  // The summary file stands in for GitHub's, and standard output is caught to read the warning.
  const failure = { file: "x/packages/app/stories/a.stories.tsx", name: "A" };
  const summary = await Deno.makeTempFile();
  const printed: string[] = [];
  const write = Deno.stdout.writeSync;
  Deno.env.set("GITHUB_STEP_SUMMARY", summary);
  try {
    Deno.stdout.writeSync = (bytes: Uint8Array) => {
      printed.push(new TextDecoder().decode(bytes));
      return bytes.length;
    };
    const again = reportRetries([
      { failure, theme: "stories in light", passedAlone: true },
      { failure: { ...failure, name: "B" }, theme: "stories in light", passedAlone: false },
    ]);
    assertEquals(again, 1);
  } finally {
    Deno.stdout.writeSync = write;
    Deno.env.delete("GITHUB_STEP_SUMMARY");
  }
  assert(printed.join("").includes("::warning::unsteady on a hosted runner, passed alone"));
  const text = await Deno.readTextFile(summary);
  assert(text.includes("Stories that were unsteady on a hosted runner"));
  assert(text.includes("a.stories.tsx > A"));
  assert(!text.includes("> B"), "a story that failed again is not called unsteady");
  await Deno.remove(summary);
});

Deno.test("no summary path, an empty one or no lines write nothing and never throw", () => {
  Deno.env.delete("GITHUB_STEP_SUMMARY");
  appendToJobSummary(["a line"], "Heading");
  Deno.env.set("GITHUB_STEP_SUMMARY", "");
  appendToJobSummary(["a line"], "Heading");
  Deno.env.delete("GITHUB_STEP_SUMMARY");
  appendToJobSummary([], "Heading");
  assertEquals(reportRetries([]), 0);
});

/**
 * Stand-in packages for a run: Vitest answers each call from `answers` in order, and every call's
 * filters and options are recorded. The plugin and the provider make nothing.
 */
function fakePackages(answers: readonly FakeAnswer[], calls: FakeCall[]): RunPackages {
  let next = 0;
  return {
    vitest: {
      startVitest(filters, options) {
        calls.push({ filters, options });
        const answer = answers[Math.min(next++, answers.length - 1)];
        const run = runOf(answer ?? { failed: [], passed: 0, unhandled: 0 });
        reportFiles(options, run.state.getFiles());
        return Promise.resolve(run);
      },
    },
    plugin: { storybookTest: () => Promise.resolve([]) },
    provider: { playwright: () => ({}) },
  };
}

interface FakeAnswer {
  readonly failed: readonly string[];
  readonly passed: number;
  readonly unhandled: number;
}

interface FakeCall {
  readonly filters: readonly string[];
  readonly options: Record<string, unknown>;
}

function runOf(answer: FakeAnswer): VitestRun {
  const file = {
    filepath: "D:/w/packages/app/stories/slashMenu.stories.tsx",
    tasks: [
      ...answer.failed.map((name) => test(name, "fail")),
      ...[...Array(answer.passed)].map((_, index) => test(`Passing ${index}`, "pass")),
    ],
    // As Vitest does, a file over a failed test is failed too, and its own count takes in both.
    result: { state: answer.failed.length > 0 ? "fail" : "pass" },
  };
  return {
    state: {
      getCountOfFailedTests: () => answer.failed.length + (answer.failed.length > 0 ? 1 : 0),
      getUnhandledErrors: () => [...Array(answer.unhandled)].map(() => new Error("unhandled")),
      getFiles: () => [file],
    },
    close: () => Promise.resolve(),
  };
}

const LIGHT: readonly ProjectPlan[] = [{ theme: "light", ratio: 1 }];

/**
 * The result of a first run of one group in which the stories named in `failed` failed and
 * `unhandled` errors came from outside a test, as runGroup reports it.
 */
function firstRun(failed: readonly string[], unhandled = 0): GroupResult {
  const tally = tallyTests(runOf({ failed, passed: 3, unhandled }).state.getFiles());
  return {
    failed: failed.length + unhandled,
    files: 1,
    disconnected: false,
    advice: [],
    failures: tally.failures,
    passed: tally.passed,
    unhandled,
    lost: [],
    silent: false,
  };
}

Deno.test("a hosted run runs each failed story again alone, and a story that passes alone no longer counts", async () => {
  const calls: FakeCall[] = [];
  // The second try passes (one test ran, nothing failed); the third fails again.
  const packages = fakePackages([
    { failed: [], passed: 1, unhandled: 0 },
    { failed: ["Docked with the chips"], passed: 0, unhandled: 0 },
  ], calls);
  const result = firstRun(["Open under the slash", "Docked with the chips"]);
  assertEquals(await failedAfterRetries(packages, LIGHT, result, "en", true), 1);
  assertEquals(calls.length, 2);
  assertEquals(calls.map((call) => call.filters), [
    ["D:/w/packages/app/stories/slashMenu.stories.tsx"],
    ["D:/w/packages/app/stories/slashMenu.stories.tsx"],
  ]);
  assertEquals(calls.map((call) => call.options["testNamePattern"]), [
    namePattern("Open under the slash"),
    namePattern("Docked with the chips"),
  ]);
});

Deno.test("a story that fails once in a real run and passes alone leaves no failure behind", async () => {
  const packages = fakePackages([
    { failed: ["Board, the bar at rest"], passed: 460, unhandled: 0 },
    { failed: [], passed: 1, unhandled: 0 },
  ], []);
  const first = await runGroup(packages, LIGHT, [], "en");
  assertEquals(first.failed, 1, "the file over the failed test is not a second failure");
  assertEquals(await failedAfterRetries(packages, LIGHT, first, "en", true), 0);
});

Deno.test("a file that could not be loaded is a failure of its own, which no second try takes away", () => {
  const failed = { state: "fail" };
  const at = (tasks: unknown[], result: unknown) => ({ filepath: "a.tsx", tasks, result });
  // Nothing under the file failed, so the file did; a suite that broke counts once, not twice.
  assertEquals(tallyTests([at([], failed)]).broken, 1);
  assertEquals(tallyTests([at([test("Rest", "pass")], failed)]).broken, 1);
  const suite = { type: "suite", name: "Note", tasks: [], result: failed };
  assertEquals(tallyTests([at([suite], failed)]).broken, 1);
  // A failed test marks its file failed and nothing more, unless the file has an error of its own.
  assertEquals(tallyTests([at([test("Typing", "fail")], failed)]).broken, 0);
  const torn = { state: "fail", errors: [{ message: "after all" }] };
  assertEquals(tallyTests([at([test("Typing", "fail")], torn)]).broken, 1);
  assertEquals(tallyTests([at([test("Rest", "pass")], { state: "pass" })]).broken, 0);
});

Deno.test("a run that is not on a hosted runner never runs a story again and keeps its count", async () => {
  const calls: FakeCall[] = [];
  const packages = fakePackages([{ failed: [], passed: 1, unhandled: 0 }], calls);
  const result = firstRun(["Open under the slash"], 1);
  assertEquals(await failedAfterRetries(packages, LIGHT, result, "en", false), 2);
  assertEquals(calls.length, 0);
});

Deno.test("an error outside a test keeps failing a hosted run, and a second try that ran nothing is no pass", async () => {
  const calls: FakeCall[] = [];
  const packages = fakePackages([
    { failed: [], passed: 0, unhandled: 0 },
    { failed: [], passed: 1, unhandled: 0 },
  ], calls);
  // The filter matched nothing the second time: zero tests passed, so the story stays failed.
  const first = firstRun(["A story"], 2);
  assertEquals(await failedAfterRetries(packages, LIGHT, first, "en", true), 3);
  // With the story passing alone, only the two unhandled errors are left.
  const again = firstRun(["A story"], 2);
  assertEquals(await failedAfterRetries(packages, LIGHT, again, "en", true), 2);
});

Deno.test("a group that did not connect and a clean group are never run again", async () => {
  const calls: FakeCall[] = [];
  const packages = fakePackages([{ failed: [], passed: 1, unhandled: 0 }], calls);
  const clean = firstRun([]);
  assertEquals(await failedAfterRetries(packages, LIGHT, clean, "en", true), 0);
  const lost = { ...firstRun(["Story"]), disconnected: true };
  assertEquals(await failedAfterRetries(packages, LIGHT, lost, "en", true), 1);
  assertEquals(calls.length, 0);
});
