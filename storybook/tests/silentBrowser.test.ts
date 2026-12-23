/**
 * @module
 * The watchdog of a story run (silentBrowser.ts, #4008): how long a run may be silent, what it does
 * when it is (ends the browsers this run started, says so in the log and the job summary, ends the
 * run when Vitest does not finish), which browsers are this run's, how the reporter tells it what
 * Vitest does, and how a group of story files reads a run it ended. Every clock is a fake one the
 * test moves by hand, so none of it waits for real time. Hostile: limits that are not numbers or that
 * would lengthen the wait, prototype names as files, modules that throw, process trees that loop.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ArgumentError } from "../../packages/validation/errors.ts";
import { ownBrowserIds, type ProcessRow } from "../scripts/browserReady.ts";
import {
  BROWSER_CONNECT_TIMEOUT_MS,
  type GroupResult,
  hostedWatch,
  type ProjectPlan,
  runGroup,
  runLostFilesAgain,
  type RunPackages,
  STORY_TIMEOUT_MS,
  type VitestRun,
} from "../scripts/interactionTests.ts";
import {
  deafLine,
  LEAST_SILENCE_LIMIT_SECONDS,
  moduleFile,
  SILENCE_GRACE_MS,
  SILENCE_LIMIT_MS,
  type SilenceActions,
  type SilenceClock,
  silenceLimitMs,
  silenceReporter,
  type SilenceSettings,
  silenceSettings,
  SilenceWatch,
  silentAgainLine,
  silentLine,
  stuckLine,
} from "../scripts/silentBrowser.ts";
import {
  parseProofArguments,
  PROOF_LIMIT_SECONDS,
  proofProblems,
} from "../scripts/silentBrowserProof.ts";
import {
  shouldSpin,
  SILENT_STATE_VARIABLE,
  silentAnswer,
  stateAddress,
} from "../fixtures/silentState.ts";

/**
 * A clock the test moves by hand: timers fire in order of their time when `advance` passes it.
 */
class HandClock implements SilenceClock {
  at = 0;
  #next = 1;
  readonly #timers = new Map<number, { due: number; callback: () => void }>();

  now(): number {
    return this.at;
  }

  after(milliseconds: number, callback: () => void): unknown {
    const handle = this.#next++;
    this.#timers.set(handle, { due: this.at + milliseconds, callback });
    return handle;
  }

  cancel(handle: unknown): void {
    if (typeof handle === "number") this.#timers.delete(handle);
  }

  /**
   * How many timers are waiting.
   */
  get waiting(): number {
    return this.#timers.size;
  }

  /**
   * Moves time on by `milliseconds`, firing every timer that falls due, in order, and lets
   * what they started finish.
   */
  async advance(milliseconds: number): Promise<void> {
    const end = this.at + milliseconds;
    for (;;) {
      const due = [...this.#timers.entries()].filter(([, timer]) => timer.due <= end)
        .sort((left, right) => left[1].due - right[1].due)[0];
      if (due === undefined) break;
      this.#timers.delete(due[0]);
      this.at = Math.max(this.at, due[1].due);
      due[1].callback();
      for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    }
    this.at = end;
  }
}

/**
 * Actions that record what the watchdog did.
 */
function recordedActions(ended = 1, failing = false): {
  actions: SilenceActions;
  said: string[];
  summarized: string[][];
  exits: number[];
  ends: () => number;
} {
  const said: string[] = [];
  const summarized: string[][] = [];
  const exits: number[] = [];
  let ends = 0;
  return {
    actions: {
      endBrowsers: () => {
        ends += 1;
        return failing ? Promise.reject(new RangeError("no process list")) : Promise.resolve(ended);
      },
      exit: (code) => void exits.push(code),
      say: (line) => void said.push(line),
      summarize: (lines, heading) => void summarized.push([heading, ...lines]),
    },
    said,
    summarized,
    exits,
    ends: () => ends,
  };
}

const SETTINGS: SilenceSettings = { limitMs: 300_000, firstLimitMs: 480_000, graceMs: 30_000 };
const FILE = "D:/a/Notorious/Notorious/packages/app/stories/connectFrame.stories.tsx";

Deno.test("the silence limit is above the longest a story may take and well under the job's limit", () => {
  // Vitest ends a story at STORY_TIMEOUT_MS and reports; the watchdog waits a minute longer.
  assert(SILENCE_LIMIT_MS >= STORY_TIMEOUT_MS + 60_000);
  // The slowest story of the hung job took 22.7 seconds and the longest gap was 10.7 seconds.
  assert(SILENCE_LIMIT_MS > 10 * 22_736);
  // The job's limit is 45 minutes: a hang costs 5 minutes and a second one another 5.
  assert(2 * (SILENCE_LIMIT_MS + SILENCE_GRACE_MS) < 45 * 60_000 / 4);
  assert(SILENCE_GRACE_MS <= 60_000);
});

Deno.test("silence limit: the variable may shorten it to whole seconds, never lengthen it", () => {
  assertEquals(silenceLimitMs(undefined), SILENCE_LIMIT_MS);
  assertEquals(silenceLimitMs("20"), 20_000);
  assertEquals(silenceLimitMs(String(LEAST_SILENCE_LIMIT_SECONDS)), 10_000);
  assertEquals(silenceLimitMs("300"), 300_000);
  // Longer than the limit, shorter than the least, and anything that is not a whole number.
  for (
    const text of ["301", "9", "0", "99999", "-20", "1e2", "20.5", "0x20", " 20", "20 ", "", "+20"]
  ) {
    assertEquals(silenceLimitMs(text), SILENCE_LIMIT_MS, JSON.stringify(text));
  }
  for (const text of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "NaN", "Infinity"]) {
    assertEquals(silenceLimitMs(text), SILENCE_LIMIT_MS, JSON.stringify(text));
  }
  assertEquals(silenceLimitMs("50", 40_000), 40_000, "the limit given is the one never passed");
});

Deno.test("silence settings: the first limit adds the time a browser may take to connect", () => {
  assertEquals(silenceSettings(BROWSER_CONNECT_TIMEOUT_MS, undefined), {
    limitMs: 300_000,
    firstLimitMs: 300_000 + BROWSER_CONNECT_TIMEOUT_MS,
    graceMs: SILENCE_GRACE_MS,
  });
  assertEquals(silenceSettings(1_000, "20").firstLimitMs, 21_000);
});

Deno.test("watchdog: a run that keeps reporting is never ended, however long it takes", async () => {
  const clock = new HandClock();
  const kit = recordedActions();
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  watch.start();
  watch.fileStarted(FILE);
  // Two hours of tests, one finishing every four minutes: each is under the limit, none is silence.
  for (let minutes = 0; minutes < 120; minutes += 4) {
    await clock.advance(240_000);
    watch.activity();
  }
  assertEquals([watch.wentSilent, kit.ends(), kit.said, kit.exits], [false, 0, [], []]);
  watch.stop();
  assertEquals(clock.waiting, 0, "no timer is left");
});

Deno.test("watchdog: a run silent past the limit has its browsers ended once and says so", async () => {
  const clock = new HandClock();
  const kit = recordedActions(2);
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  watch.start();
  watch.fileStarted(FILE);
  await clock.advance(299_000);
  assertEquals(watch.wentSilent, false, "not before the limit");
  await clock.advance(2_000);
  assertEquals([watch.wentSilent, kit.ends(), watch.silentFiles], [true, 1, [FILE]]);
  assertEquals(kit.said, [silentLine(300, [FILE], 2)]);
  assertEquals(kit.summarized, [["A browser went silent", silentLine(300, [FILE], 2)]]);
  assert(kit.said[0]?.includes("packages/app/stories/connectFrame.stories.tsx"));
  assert(!kit.said[0]?.includes("D:/a/"), "the runner's folder is not in the line");
  // Vitest finishes within the grace: the run is not ended from here.
  watch.stop();
  await clock.advance(10 * SETTINGS.graceMs);
  assertEquals(kit.exits, []);
  assertEquals(kit.ends(), 1, "the browsers are ended once");
  assertEquals(clock.waiting, 0);
});

Deno.test("watchdog: silence before anything is heard is judged by the longer first limit", async () => {
  const clock = new HandClock();
  const kit = recordedActions();
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  watch.start();
  await clock.advance(479_000);
  assertEquals(watch.wentSilent, false, "a browser may take 180 seconds to connect");
  await clock.advance(2_000);
  assertEquals([watch.wentSilent, kit.ends(), watch.silentFiles], [true, 1, []]);
  assert(kit.said[0]?.includes("no story file was running"));
  watch.stop();
});

Deno.test("watchdog: a Vitest that does not finish within the grace ends the run, failed, naming the files", async () => {
  const clock = new HandClock();
  const kit = recordedActions();
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  watch.start();
  watch.fileStarted(FILE);
  watch.fileStarted(`${FILE}.second`);
  watch.fileEnded(`${FILE}.second`);
  await clock.advance(301_000);
  await clock.advance(SETTINGS.graceMs - 2_000);
  assertEquals(kit.exits, [], "not before the grace has passed");
  await clock.advance(2_000);
  assertEquals(kit.exits, [1]);
  assertEquals(kit.said.at(-1), stuckLine(30, [FILE]));
  assertEquals(kit.summarized.length, 2);
  assert(kit.said.at(-1)?.includes("failed"));
  watch.stop();
  assertEquals(clock.waiting, 0);
});

Deno.test("watchdog: browsers that cannot be ended are logged and the grace still ends the run", async () => {
  const clock = new HandClock();
  const kit = recordedActions(0, true);
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  watch.start();
  watch.fileStarted(FILE);
  await clock.advance(301_000);
  assertEquals(watch.wentSilent, true);
  assertEquals(kit.said[0], silentLine(300, [FILE], 0));
  await clock.advance(SETTINGS.graceMs + 1);
  assertEquals(kit.exits, [1]);
  watch.stop();
});

Deno.test("watchdog: stopped, it does nothing more and leaves no timer, however often it is stopped", async () => {
  const clock = new HandClock();
  const kit = recordedActions();
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  watch.start();
  watch.stop();
  watch.stop();
  await clock.advance(10 * SETTINGS.firstLimitMs);
  assertEquals([kit.ends(), kit.said, kit.exits, clock.waiting], [0, [], [], 0]);
  // One stopped while its browsers were being ended starts no grace period.
  const second = new SilenceWatch(SETTINGS, kit.actions, clock);
  second.start();
  await clock.advance(SETTINGS.firstLimitMs);
  second.stop();
  await clock.advance(10 * SETTINGS.graceMs);
  assertEquals(kit.exits, []);
  assertEquals(clock.waiting, 0);
});

Deno.test("watchdog: hostile: files named by prototype words and text edges are named, never read as fields", async () => {
  const clock = new HandClock();
  const kit = recordedActions();
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  watch.start();
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) watch.fileStarted(word);
  await clock.advance(SETTINGS.firstLimitMs);
  assertEquals(new Set(watch.silentFiles), new Set([...PROTOTYPE_WORDS, ...TEXT_EDGES]));
  watch.stop();
});

Deno.test("module files: a module names its file by its id, and anything else names none", () => {
  assertEquals(moduleFile({ moduleId: FILE }), FILE);
  const hostile = [
    undefined,
    null,
    3,
    "x",
    {},
    { moduleId: 5 },
    {
      get moduleId() {
        throw new RangeError("a getter that throws");
      },
    },
    new Proxy({}, {
      getOwnPropertyDescriptor: () => {
        throw new RangeError("a proxy that throws");
      },
    }),
    ...PROTOTYPE_WORDS,
  ];
  for (const value of hostile) assertEquals(moduleFile(value), undefined, String(value));
});

Deno.test("the reporter tells the watchdog every file and every test, and nothing else it hears throws", async () => {
  const clock = new HandClock();
  const kit = recordedActions();
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  const reporter = silenceReporter(watch);
  assertEquals(
    Object.keys(reporter).sort(),
    ["onTestCaseReady", "onTestCaseResult", "onTestModuleEnd", "onTestModuleStart"],
  );
  watch.start();
  reporter["onTestModuleStart"]?.({ moduleId: FILE });
  await clock.advance(290_000);
  reporter["onTestCaseReady"]?.({});
  await clock.advance(290_000);
  reporter["onTestCaseResult"]?.({});
  await clock.advance(290_000);
  assertEquals(watch.wentSilent, false, "each hook is a sign of life");
  reporter["onTestModuleEnd"]?.({ moduleId: FILE });
  assertEquals(watch.heard, true);
  // A module of no name still counts as a sign of life, and names no file.
  for (const hook of ["onTestModuleStart", "onTestModuleEnd"]) {
    for (const value of [undefined, null, {}, ...PROTOTYPE_WORDS]) reporter[hook]?.(value);
  }
  await clock.advance(SETTINGS.limitMs + 1_000);
  assertEquals([watch.wentSilent, watch.silentFiles], [true, []]);
  watch.stop();
});

Deno.test("silent lines: each says what happened in plain words, and the files lose the runner's folder", () => {
  assert(silentLine(301, [], 1).includes("a browser went silent"));
  assert(stuckLine(30, [FILE]).includes("did not finish 30 seconds"));
  assert(silentAgainLine([FILE], "stories in dark").includes("went silent again"));
  assert(silentAgainLine([FILE], "stories in dark").includes("packages/app/stories/"));
  assert(deafLine().includes("reporter hooks"));
});

Deno.test("own browsers: only a driven browser under this process is listed, never a person's or another run's", () => {
  const driven = "msedge.exe --remote-debugging-pipe --headless";
  const helper = "msedge.exe --type=renderer --remote-debugging-pipe";
  const row = (id: number, parent: number, name: string, command: string): ProcessRow => ({
    id,
    parent,
    name,
    command,
  });
  const rows = [
    row(10, 1, "deno.exe", "deno run"),
    row(11, 10, "node.exe", "playwright driver"),
    row(12, 11, "msedge.exe", driven),
    row(13, 12, "msedge.exe", helper),
    row(14, 10, "chrome.exe", driven),
    row(20, 1, "deno.exe", "another run"),
    row(21, 20, "msedge.exe", driven),
    row(30, 1, "msedge.exe", "msedge.exe --profile-directory=Default"),
    row(31, 1, "msedge.exe", driven),
    row(32, 10, "msedge.exe", "msedge.exe --new-window"),
    row(33, 10, "notepad.exe", driven),
    row(10, 10, "msedge.exe", driven),
  ];
  assertEquals(ownBrowserIds(rows.slice(0, 11), 10), [12, 14]);
  assertEquals(ownBrowserIds(rows.slice(0, 11), 20), [21]);
  assertEquals(ownBrowserIds(rows.slice(0, 11), 999), []);
  assertEquals(ownBrowserIds([], 10), []);
  // The process itself is never one of its own browsers, and a tree that loops is read once.
  assertEquals(ownBrowserIds(rows, 10), [12, 14]);
  const loop = [row(1, 2, "msedge.exe", driven), row(2, 1, "msedge.exe", driven)];
  assertEquals(ownBrowserIds(loop, 10), []);
});

/**
 * The plan every fake run is for.
 */
const DARK: readonly ProjectPlan[] = [{ theme: "dark", ratio: 1 }];

/**
 * A finished run of Vitest's shape, with the files it holds and the errors it reported.
 */
function finishedRun(files: unknown[], unhandled: unknown[], failedTests: number): VitestRun {
  return {
    state: {
      getCountOfFailedTests: () => failedTests,
      getUnhandledErrors: () => unhandled,
      getFiles: () => files,
    },
    close: () => Promise.resolve(),
  };
}

/**
 * Stand-in packages whose Vitest answers each call by `answer`, given the options it was started with.
 */
function packagesAnswering(answer: (options: Record<string, unknown>) => Promise<VitestRun>) {
  const packages: RunPackages = {
    vitest: { startVitest: (_filters, options) => answer(options) },
    plugin: { storybookTest: () => Promise.resolve([]) },
    provider: { playwright: () => ({}) },
  };
  return packages;
}

/**
 * The file a closed connection cut off, as Vitest reports it afterwards: failed, with one error.
 */
function cutOffFile(): unknown {
  return {
    filepath: FILE,
    tasks: [],
    result: { state: "fail", errors: [{ message: "Browser connection was closed" }] },
  };
}

/**
 * The unhandled error Vitest reports for that file.
 */
function cutOffError(): unknown {
  return {
    message: `Failed to run the test ${FILE}.`,
    cause: {
      message: "Browser connection was closed",
      code: "VITEST_BROWSER_CONNECTION_CLOSED",
    },
  };
}

/**
 * A file that ran and passed its one test.
 */
function passedFile(): unknown {
  return {
    filepath: FILE,
    tasks: [{ type: "test", name: "Goes silent", result: { state: "pass" } }],
    result: { state: "pass", errors: [] },
  };
}

/**
 * What a fake run records of how Vitest was started.
 */
interface Seen {
  reporters: unknown[];
  calls: number;
}

/**
 * Stand-in packages for a page that goes silent: Vitest hears of the file starting, then the clock
 * moves past the limit so the watchdog acts, and Vitest answers as it does once the browser is gone.
 */
function silentPackages(clock: HandClock, seen: Seen, watchOf: () => SilenceWatch): RunPackages {
  return packagesAnswering(async (options) => {
    seen.calls += 1;
    const reporters = options["reporters"];
    seen.reporters = Array.isArray(reporters) ? reporters : [];
    // The reporter the watchdog gave Vitest is the one that hears the file start.
    const hooks = seen.reporters.find((reporter) => typeof reporter === "object");
    const started = Reflect.get(hooks ?? {}, "onTestModuleStart");
    if (typeof started === "function") started({ moduleId: FILE });
    await clock.advance(SETTINGS.limitMs + 1_000);
    assert(watchOf().wentSilent);
    return finishedRun([cutOffFile()], [cutOffError()], 1);
  });
}

/**
 * A silent run of one group, and what it came to.
 */
async function silentGroup(): Promise<{
  clock: HandClock;
  kit: ReturnType<typeof recordedActions>;
  seen: Seen;
  packages: RunPackages;
  result: GroupResult;
}> {
  const clock = new HandClock();
  const kit = recordedActions();
  const watch = new SilenceWatch(SETTINGS, kit.actions, clock);
  const seen: Seen = { reporters: [], calls: 0 };
  const packages = silentPackages(clock, seen, () => watch);
  const result = await runGroup(packages, DARK, [], "en", undefined, watch);
  return { clock, kit, seen, packages, result };
}

Deno.test("a group that went silent counts its running files as lost, once, and stops the watchdog", async () => {
  const { clock, kit, seen, result } = await silentGroup();
  assertEquals(seen.reporters[0], "verbose");
  assertEquals(typeof seen.reporters[1], "object");
  assertEquals([result.silent, result.lost, result.failed], [true, [FILE], 1]);
  assertEquals(kit.ends(), 1);
  assertEquals(clock.waiting, 0, "the watchdog's timers are gone when the group is");
});

Deno.test("a browser that goes silent and comes back in the second try is a warning, not a failure", async () => {
  const { result } = await silentGroup();
  // The second try finds nothing wrong: its Vitest answers with the one file passed.
  const passed = packagesAnswering(() => Promise.resolve(finishedRun([passedFile()], [], 0)));
  const final = await runLostFilesAgain(passed, DARK, result, "en", () => Promise.resolve(0), null);
  assertEquals([final.failed, final.silent], [0, true]);
});

Deno.test("a browser that goes silent in the second try as well fails the job and is not tried a third time", async () => {
  const { clock, seen, result } = await silentGroup();
  assertEquals(result.silent, true);
  // The second try's run goes silent too, and its own watchdog says so.
  const again = new SilenceWatch(SETTINGS, recordedActions().actions, clock);
  const silentAgain = silentPackages(clock, seen, () => again);
  const retried = await runLostFilesAgain(
    silentAgain,
    DARK,
    result,
    "en",
    () => Promise.resolve(0),
    again,
  );
  assertEquals([retried.silent, retried.failed > 0, retried.lost], [true, true, [FILE]]);
  assertEquals(seen.calls, 2, "two runs and no third");
  assertEquals(clock.waiting, 0);
});

Deno.test("a watched run that heard nothing of its files is one failure more, and an unwatched run is as it was", async () => {
  const clock = new HandClock();
  const watch = new SilenceWatch(SETTINGS, recordedActions().actions, clock);
  const ran = packagesAnswering(() => Promise.resolve(finishedRun([passedFile()], [], 0)));
  // The watchdog heard nothing, though a file ran: its hooks are not the ones Vitest calls.
  const deaf = await runGroup(ran, DARK, [], "en", undefined, watch);
  assertEquals([deaf.failed, deaf.silent], [1, false]);
  assertEquals(clock.waiting, 0);
  const unwatched = await runGroup(ran, DARK, [], "en", undefined, null);
  assertEquals([unwatched.failed, unwatched.silent, unwatched.passed], [0, false, 1]);
  const heard = new SilenceWatch(SETTINGS, recordedActions().actions, clock);
  heard.activity();
  assertEquals((await runGroup(ran, DARK, [], "en", undefined, heard)).failed, 0);
  heard.stop();
});

Deno.test("the watchdog is made only on a hosted runner, and its limit may be shortened by the variable", () => {
  assertEquals(hostedWatch(false), null);
  const watch = hostedWatch(true);
  assert(watch instanceof SilenceWatch);
  watch.stop();
});

Deno.test("fixture state: the page asks only a loopback address, and anything but spin passes", () => {
  const address = "http://127.0.0.1:50123/state";
  // The one address the page asks is a loopback one; every other value leaves the story passing.
  assertEquals(stateAddress({ [SILENT_STATE_VARIABLE]: address }), address);
  const refused = [
    undefined,
    null,
    {},
    { [SILENT_STATE_VARIABLE]: "" },
    { [SILENT_STATE_VARIABLE]: 5 },
    { [SILENT_STATE_VARIABLE]: "http://example.com/state" },
    { [SILENT_STATE_VARIABLE]: "http://127.0.0.1:50123/other" },
    { [SILENT_STATE_VARIABLE]: "http://127.0.0.1.evil.test:1/state" },
    { [SILENT_STATE_VARIABLE]: "http://127.0.0.1:123456/state" },
    { [SILENT_STATE_VARIABLE]: `${address}?x=${"a".repeat(200)}` },
    ...PROTOTYPE_WORDS,
  ];
  for (const environment of refused) {
    assertEquals(stateAddress(environment), null, String(environment));
  }
  assertEquals(silentAnswer("once", 1), "spin");
  assertEquals(silentAnswer("once", 2), "pass");
  assertEquals(silentAnswer("always", 7), "spin");
  assertEquals(shouldSpin("spin"), true);
  for (const text of ["pass", "", "Spin", "spin ", "<html>500</html>", ...PROTOTYPE_WORDS]) {
    assertEquals(shouldSpin(text), false, JSON.stringify(text));
  }
});

Deno.test("silent proof: the arguments are read by name, and what a run came to is judged by its mode", () => {
  // The defaults, then each option by name, then every word that is not one.
  assertEquals(parseProofArguments([]), { mode: "once", limitSeconds: PROOF_LIMIT_SECONDS });
  assertEquals(parseProofArguments(["--hangs=always", "--limit=30"]), {
    mode: "always",
    limitSeconds: 30,
  });
  for (
    const word of [
      "--hangs=twice",
      "--limit=",
      "--limit=1e3",
      "--limit=-1",
      "--limit=99999",
      "x",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertThrows(() => parseProofArguments([word]), ArgumentError, undefined, word);
  }
  const said = "a browser went silent ... passed on a second try";
  assertEquals(proofProblems("once", { exitCode: 0, output: said, asks: 2 }), []);
  assertEquals(proofProblems("once", { exitCode: 1, output: said, asks: 2 }).length, 1);
  assertEquals(proofProblems("once", { exitCode: 0, output: said, asks: 1 }).length, 1);
  assertEquals(proofProblems("once", { exitCode: 0, output: "", asks: 2 }).length, 2);
  const again = "a browser went silent ... went silent again";
  assertEquals(proofProblems("always", { exitCode: 1, output: again, asks: 2 }), []);
  assertEquals(proofProblems("always", { exitCode: 0, output: again, asks: 2 }).length, 1);
  assertEquals(proofProblems("always", { exitCode: 1, output: "", asks: 2 }).length, 2);
});

/**
 * A group result, to prove the type still has the field the watchdog adds.
 */
const SILENT_RESULT: GroupResult = {
  failed: 1,
  files: 1,
  disconnected: false,
  advice: [],
  failures: [],
  passed: 0,
  unhandled: 0,
  lost: [FILE],
  silent: true,
};

Deno.test("a group result says whether its browser went silent", () => {
  assertEquals(SILENT_RESULT.silent, true);
});
