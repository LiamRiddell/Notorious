/**
 * @module
 * Fault-injection tests: the check breaks honestly. A browser that throws, a page that never
 * answers, a rule that throws, a run past its deadline and hostile command-line and story values
 * each end in a report that says what happened, never a hang, a crash or a finding lost in silence.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { browserCall, type CheckBrowser, type CheckPage } from "../core/browser.ts";
import { DEFAULT_PAGE_LIMITS, guardPage, pastDeadline, withDeadline } from "../core/deadline.ts";
import {
  type CheckTarget,
  type CheckVariant,
  drawFailureReason,
  notReached,
  pictureName,
  runCheck,
} from "../core/engine.ts";
import { DEFAULT_CONFIGURATION } from "../core/config.ts";
import { checkSnapshot } from "../core/rules/ruleSet.ts";
import type { SnapshotRule } from "../core/rules/rule.ts";
import { reportFor } from "../core/rules/rule.ts";
import { ArgumentError, IOError, NotFoundError, TimeoutError } from "../core/validation.ts";
import { outputPathWithin, parseCommandLine } from "../main.ts";
import { storyAddress, storyTarget } from "../adapters/notorious/storybook.ts";
import { cssPathText, surfaceTailwindInput } from "../workbench/buildWorkbench.ts";
import { elementOf, snapshotOf, TEST_PLACE } from "./snapshotFixtures.ts";

const VARIANT: CheckVariant = { name: "light", viewport: { w: 1200, h: 900 }, probes: false };
const QUICK_LIMITS = { open: 30, call: 30, screenshot: 30 };

/**
 * A target that draws at a fixed address.
 */
function targetOf(id: string): CheckTarget {
  return { id, url: () => `http://127.0.0.1/${id}` };
}

/**
 * A page that answers a plain snapshot, or never answers opening the addresses `hangOn` names.
 */
function fakePage(hangOn: ReadonlySet<string> = new Set()): CheckPage {
  return {
    open: (url) =>
      [...hangOn].some((id) => url.endsWith(id)) ? new Promise(() => {}) : Promise.resolve(),
    evaluate: () => Promise.resolve(snapshotOf([elementOf(1)])),
    pressKey: () => Promise.resolve(),
    pointerMove: () => Promise.resolve(),
    pointerDown: () => Promise.resolve(),
    pointerUp: () => Promise.resolve(),
    screenshot: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
}

/**
 * A browser over `makePage`, counting the pages it opens.
 */
function fakeBrowser(makePage: () => Promise<CheckPage>): CheckBrowser & { opened: () => number } {
  let opened = 0;
  return {
    newPage: () => {
      opened++;
      return makePage();
    },
    close: () => Promise.resolve(),
    opened: () => opened,
  };
}

/**
 * Runs the check over `ids` with the quick limits.
 */
function runOver(browser: CheckBrowser, ids: readonly string[], deadline?: number) {
  return runCheck({
    browser,
    targets: ids.map(targetOf),
    variants: [VARIANT],
    configuration: DEFAULT_CONFIGURATION,
    pictures: null,
    focusStops: 0,
    pointerControls: 0,
    limits: QUICK_LIMITS,
    ...(deadline === undefined ? {} : { deadline }),
  });
}

Deno.test("faults: a browser that cannot open a page fails each target, and the run ends", async () => {
  const browser = fakeBrowser(() => Promise.reject(new IOError({ message: "no browser" })));
  const report = await runOver(browser, ["one", "two"]);
  assertEquals(report.failures.map((failure) => failure.target), ["one", "two"]);
  assertStringIncludes(report.failures[0]?.reason ?? "", "no browser");
  assertEquals(report.findings.length, 0);
});

Deno.test("faults: a page that never answers times out, and the next target gets a fresh page", async () => {
  const browser = fakeBrowser(() => Promise.resolve(fakePage(new Set(["stuck"]))));
  const report = await runOver(browser, ["stuck", "fine"]);
  assertEquals(report.failures.length, 1);
  assertEquals(report.failures[0]?.target, "stuck");
  assertStringIncludes(report.failures[0]?.reason ?? "", "did not finish");
  // The stuck page was dropped, so "fine" was drawn on a page of its own.
  assertEquals(browser.opened(), 2);
});

Deno.test("faults: a browser that never opens a page times out instead of hanging", async () => {
  const browser = fakeBrowser(() => new Promise(() => {}));
  const report = await runOver(browser, ["one"]);
  assertStringIncludes(report.failures[0]?.reason ?? "", "a new page did not finish");
});

Deno.test("faults: a bug in the check itself is thrown, not reported as a target's failure", async () => {
  const browser = fakeBrowser(() => Promise.reject(new RangeError("a bug")));
  await assertRejects(() => runOver(browser, ["one"]), RangeError);
  assertThrows(() => drawFailureReason(new Error("plain")), Error, "plain");
  assertThrows(() => drawFailureReason("text"));
  assertEquals(drawFailureReason(new NotFoundError({ message: "gone" })), "gone");
});

Deno.test("faults: a run past its deadline reports every target it did not reach", async () => {
  const browser = fakeBrowser(() => Promise.resolve(fakePage()));
  const report = await runOver(browser, ["one", "two", "three"], 0);
  assertEquals(report.failures.length, 3);
  assert(report.failures.every((failure) => failure.reason.includes("deadline")));
  assertEquals(notReached([targetOf("x")], 90_000)[0]?.reason.includes("90 s"), true);
  assertEquals(pastDeadline(null), false);
  assertEquals(pastDeadline(100, 99), false);
  assertEquals(pastDeadline(100, 100), true);
});

Deno.test("faults: a rule that throws is reported beside the other rules' findings", () => {
  const broken: SnapshotRule = {
    id: "broken-rule",
    category: "fit",
    severity: "error",
    description: "throws",
    check: () => {
      throw new RangeError("rule bug");
    },
  };
  const working: SnapshotRule = {
    ...broken,
    id: "working-rule",
    check: (snapshot, place) =>
      snapshot.elements.map((element) =>
        reportFor(working, element, place, { message: "found", hint: "" })
      ),
  };
  const snapshot = snapshotOf([elementOf(1), elementOf(2)]);
  const result = checkSnapshot(snapshot, DEFAULT_CONFIGURATION, TEST_PLACE, [broken, working]);
  assertEquals(result.findings.length, 2);
  assertEquals(result.ruleFailures.map((failure) => failure.rule), ["broken-rule"]);
  assertStringIncludes(result.ruleFailures[0]?.reason ?? "", "rule bug");
});

Deno.test("faults: deadlines answer in time, refuse late work and clear their timers", async () => {
  assertEquals(await withDeadline(Promise.resolve(7), 50, "quick"), 7);
  await assertRejects(() => withDeadline(new Promise(() => {}), 10, "slow"), TimeoutError, "slow");
  await assertRejects(
    () => withDeadline(Promise.reject(new IOError({ message: "own" })), 50, "x"),
    IOError,
  );
  const page = guardPage({ ...fakePage(), evaluate: () => new Promise(() => {}) }, QUICK_LIMITS);
  await assertRejects(() => page.evaluate("1"), TimeoutError, "a script in the page");
  assert(DEFAULT_PAGE_LIMITS.call > 0 && DEFAULT_PAGE_LIMITS.open >= DEFAULT_PAGE_LIMITS.call);
});

Deno.test("faults: a library failure becomes an IOError, the check's own errors pass through", async () => {
  await assertRejects(
    () => browserCall("a click", () => Promise.reject(new Error("socket closed"))),
    IOError,
    "a click failed",
  );
  await assertRejects(
    () => browserCall("x", () => Promise.reject(new TimeoutError({ message: "late" }))),
    TimeoutError,
  );
  assertEquals(await browserCall("x", () => Promise.resolve(3)), 3);
});

Deno.test("faults: a hostile story id stays one value in the address and the picture name", () => {
  const hostile = '../../etc&globals=theme:dark<script>"\u202e';
  const address = new URL(storyAddress("http://127.0.0.1:1/", hostile, "theme:light"));
  assertEquals(address.searchParams.get("id"), hostile);
  assertEquals(address.searchParams.get("globals"), "theme:light");
  assertEquals(address.pathname, "/iframe.html");
  assertEquals(
    new URL(storyTarget("http://127.0.0.1:1", hostile).url(VARIANT)).host,
    "127.0.0.1:1",
  );
  const name = pictureName(hostile, "light");
  assert(/^[a-zA-Z0-9.-]+$/.test(name));
  assert(!name.includes(".."));
  assertEquals(pictureName("a".repeat(500), "light").length < 140, true);
});

Deno.test("faults: hostile command-line values are refused by their schemas", () => {
  const refused = [
    ["--stories", "../x"],
    ["--stories", "a<script>"],
    ["--stories", "a".repeat(201)],
    ["--variants", "light,__proto__"],
    ["--variants", "constructor"],
    ["--most", "1e9"],
    ["--most", "-1"],
    ["--deadline", "5"],
    ["--deadline", "NaN"],
    ["--json", "../../outside.json"],
    ["--pictures", "../escape"],
  ];
  for (const args of refused) assertThrows(() => parseCommandLine(args, Deno.cwd()), ArgumentError);
  const options = parseCommandLine(["--json", "out/report.json", "--deadline", "60"], Deno.cwd());
  assert(options.json?.endsWith("report.json"));
  assertEquals(options.deadline, 60_000);
  assertEquals(parseCommandLine([], Deno.cwd()).deadline, 900_000);
});

Deno.test("faults: an output path may not climb out of its root", () => {
  const root = Deno.cwd();
  assert(outputPathWithin("a/b.json", root).endsWith("b.json"));
  assertThrows(() => outputPathWithin("../a.json", root), ArgumentError);
  assertThrows(() => outputPathWithin("a/../../b.json", root), ArgumentError);
  assert(outputPathWithin("a/../b.json", root).endsWith("b.json"));
});

Deno.test("faults: a surface folder cannot break out of Tailwind's source string", () => {
  assertEquals(cssPathText('C:\\work\\a"b'), 'C:/work/a\\"b');
  assertThrows(() => cssPathText("C:/work\n@import 'evil';"), ArgumentError);
  assertThrows(() => cssPathText("C:/work\u0000"), ArgumentError);
  const input = surfaceTailwindInput('C:/work/say "hi"');
  assertStringIncludes(input, '@source "C:/work/say \\"hi\\"/*.tsx";');
});
