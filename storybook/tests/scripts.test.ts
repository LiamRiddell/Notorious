/// <reference lib="dom" />
import { storyAnswer } from "./storyAnswer.ts";
import { assert, assertEquals } from "@std/assert";
import {
  NUMERIC_EDGES,
  PATH_ESCAPES,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  budgetOf,
  FPS_WINDOW_MS,
  frameStatistics,
  MAX_FRAMES,
  percentile,
  usableTimes,
} from "../scripts/frameStatistics.ts";
import {
  DRAWN_PIXELS_TAG,
  failuresOf,
  pathOnDisk,
  PIXEL_RATIO_TAG,
  PIXEL_RATIOS,
  projectName,
  storybookOptions,
} from "../scripts/interactionTests.ts";
import {
  STORY_VIEWPORT,
  STORY_VIEWPORT_GLOBAL,
  STORY_VIEWPORT_KEY,
  STORY_VIEWPORT_PARAMETER,
  STORYBOOK_VIEWPORTS,
} from "../configuration/viewport.ts";
import { NO_TRAVEL } from "../scripts/cameraTravel.ts";
import {
  budgetPasses,
  PROBE_BLOCKS,
  PROBE_BUDGET,
} from "../scripts/performanceProbe/probeSetup.ts";
import { cameraMoved, type GestureMeasurement } from "../scripts/gestureMeasure.ts";
import type { ComparisonResult } from "../scripts/imageComparison.ts";
import { type RunClock, UNREACHED_PHASE } from "../scripts/timeLimit.ts";
import {
  captureEach,
  capturePasses,
  captureStory,
  captureWithRetries,
  countLine,
  CRASHED_PHASE,
  FORCED_COLORS_TAG,
  forcedScreenshotName,
  PAGE_STORIES,
  pictureFailed,
  reportLine,
  screenshotName,
} from "../scripts/screenshots.ts";
import { contentTypeOf, servedPath, serveFolder } from "../scripts/staticServer.ts";
import {
  isStoryId,
  storyIds,
  storyPassed,
  storyUrl,
  taggedStoryIds,
} from "../scripts/storyPages.ts";
import { browserLaunch, type PlaywrightPage } from "../scripts/storybookPackages.ts";

/**
 * Frame times at a steady rate.
 */
function steady(count: number, intervalMs: number, start = 1_000): number[] {
  return Array.from(
    { length: count },
    (_, index) => start + index * intervalMs,
  );
}

Deno.test("frames: a steady 60 Hz run reads as 60 frames a second", () => {
  const statistics = frameStatistics(steady(181, 1_000 / 60));
  assertEquals(statistics?.frames, 181);
  assertEquals(statistics?.lowestFps, 60);
  assertEquals(statistics?.meanFps, 60);
  assertEquals(statistics?.p95FrameMs, 16.67);
  assertEquals(statistics?.durationMs, 3_000);
});

Deno.test("frames: one stall lowers the worst second and the longest frame", () => {
  const times = steady(120, 10);
  // Half a second with no frame at all, then the steady rate again.
  const stalled = [...times, ...steady(120, 10, present(times.at(-1)) + 500)];
  const statistics = frameStatistics(stalled);
  assertEquals(statistics?.longestFrameMs, 500);
  assert((statistics?.lowestFps ?? 0) < 60, String(statistics?.lowestFps));
  assertEquals(statistics?.p95FrameMs, 10);
});

Deno.test("frames: a run shorter than the window is measured over itself", () => {
  const statistics = frameStatistics(steady(31, 10));
  assertEquals(statistics?.lowestFps, 100);
  assert(FPS_WINDOW_MS > 300);
});

Deno.test("frames: unusable times are dropped and too few frames measure nothing", () => {
  assertEquals(
    usableTimes([1, Number.NaN, 2, 2, 1, "3", 4, Number.POSITIVE_INFINITY]),
    [1, 2, 4],
  );
  assertEquals(frameStatistics([]), undefined);
  assertEquals(frameStatistics([5]), undefined);
  assertEquals(
    frameStatistics([
      ...VALUE_EDGES,
      ...NUMERIC_EDGES.filter((value) => value < 0),
    ]),
    undefined,
  );
  assertEquals(
    usableTimes(new Array(MAX_FRAMES + 10).fill(0).map((_, i) => i)).length,
    MAX_FRAMES,
  );
  const statistics = frameStatistics(steady(10, 5), Number.NaN);
  assertEquals(statistics?.lowestFps, 200);
});

Deno.test("frames: percentiles by the nearest rank", () => {
  const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assertEquals(percentile(sorted, 0.95), 10);
  assertEquals(percentile(sorted, 0.5), 5);
  assertEquals(percentile(sorted, 0), 1);
  assertEquals(percentile(sorted, 7), 10);
  assertEquals(percentile([], 0.95), 0);
  assertEquals(percentile(sorted, Number.NaN), 0);
});

Deno.test("frames: the pan and zoom budget is read from benchmarks/budgets.json", async () => {
  const budgets = JSON.parse(
    await Deno.readTextFile(
      new URL("../../benchmarks/budgets.json", import.meta.url),
    ),
  );
  assertEquals(budgetOf(budgets, PROBE_BUDGET), {
    limit: 60,
    kind: "min",
    unit: "fps",
  });
  // Unknown ids, prototype names and values that are not budget files give nothing.
  assertEquals(budgetOf(budgets, "missing"), undefined);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(budgetOf(budgets, word), undefined);
  }
  for (const value of VALUE_EDGES) {
    assertEquals(budgetOf(value, PROBE_BUDGET), undefined);
  }
  // Entries with a limit that is not a number, or a kind that is not known, are refused.
  const hostile = {
    budgets: [{ id: PROBE_BUDGET, limit: Number.NaN, kind: "min" }, null, 7],
  };
  assertEquals(budgetOf(hostile, PROBE_BUDGET), undefined);
  assertEquals(
    budgetOf({ budgets: [{ id: "x", limit: 1, kind: "most" }] }, "x"),
    undefined,
  );
});

Deno.test("probe: a gesture counts only when the camera traveled the way it should", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const gesture = (travel: GestureMeasurement["travel"]): GestureMeasurement => ({
    frames: undefined,
    before: camera,
    after: camera,
    travel,
    pins: null,
  });
  const panned = gesture({ panPixels: 400, zoomFactor: 1, samples: 100 });
  const zoomed = gesture({ panPixels: 0, zoomFactor: 4, samples: 100 });
  assert(cameraMoved(panned, false));
  assert(!cameraMoved(panned, true));
  assert(cameraMoved(zoomed, true));
  assert(!cameraMoved(zoomed, false));
  assert(!cameraMoved(gesture(NO_TRAVEL), true));
  assert(!cameraMoved(gesture(null), false));
  // The camera's own start and end say nothing: a gesture that came back where it began still traveled.
  assert(cameraMoved(panned, false));
});

Deno.test("story pages: ids are kebab case, and safe as file names", () => {
  assert(isStoryId("canvas-board--small-board"));
  assert(isStoryId("a1"));
  for (
    const hostile of [
      ...TEXT_EDGES,
      ...PATH_ESCAPES,
      "__proto__",
      "toString",
      "a--",
      "-a",
      "A",
    ]
  ) {
    assert(!isStoryId(hostile), hostile.slice(0, 40));
  }
  assert(!isStoryId("a".repeat(201)));
  for (const value of VALUE_EDGES.filter((edge) => typeof edge !== "string")) {
    assert(!isStoryId(value));
  }
});

Deno.test("story pages: only stories with good ids are read from an index", () => {
  // Parsed from text, so `__proto__` is an entry of its own, as in a hostile index file.
  const index = JSON.parse(`{"v": 5, "entries": {
    "a--one": {"type": "story", "id": "a--one"},
    "a--docs": {"type": "docs", "id": "a--docs"},
    "evil": {"type": "story", "id": "../../etc/passwd"},
    "broken": null,
    "__proto__": {"type": "story", "id": "a--two"}
  }}`);
  assertEquals(storyIds(index), ["a--one", "a--two"]);
  for (const value of VALUE_EDGES) assertEquals(storyIds(value), []);
  assertEquals(storyIds({ entries: "nope" }), []);
});

Deno.test("story pages: the stories tagged forced-colors are captured again in high contrast", () => {
  // Parsed from text, so `__proto__` is an entry of its own, as in a hostile index file.
  const index = JSON.parse(`{"v": 5, "entries": {
    "a--one": {"type": "story", "id": "a--one", "tags": ["forced-colors", "test"]},
    "a--two": {"type": "story", "id": "a--two", "tags": ["test"]},
    "a--docs": {"type": "docs", "id": "a--docs", "tags": ["forced-colors"]},
    "a--odd": {"type": "story", "id": "a--odd", "tags": "forced-colors"},
    "evil": {"type": "story", "id": "../x", "tags": ["forced-colors"]},
    "__proto__": {"type": "story", "id": "a--three", "tags": ["forced-colors"]}
  }}`);
  assertEquals(taggedStoryIds(index, FORCED_COLORS_TAG), [
    "a--one",
    "a--three",
  ]);
  for (const value of VALUE_EDGES) {
    assertEquals(taggedStoryIds(value, FORCED_COLORS_TAG), []);
  }
  assertEquals(
    forcedScreenshotName("a--one", "dark"),
    "a--one.dark.forced.png",
  );
  assertEquals(forcedScreenshotName("../x", "dark"), undefined);
});

Deno.test("story pages: a story's address carries its theme and arguments", () => {
  const url = new URL(
    storyUrl("http://127.0.0.1:1234", "a--one", "dark", { count: 10_000 }),
  );
  assertEquals(url.pathname, "/iframe.html");
  assertEquals(url.searchParams.get("id"), "a--one");
  assertEquals(url.searchParams.get("globals"), "theme:dark");
  assertEquals(url.searchParams.get("args"), "count:10000");
  assertEquals(
    new URL(storyUrl("http://h/sb/", "a--b", "light")).pathname,
    "/sb/iframe.html",
  );
  assert(
    !new URL(storyUrl("http://h", "a--b", "light")).searchParams.has("args"),
  );
});

Deno.test("story pages: only completed or finished stories passed", () => {
  assert(storyPassed("completed") && storyPassed("finished"));
  for (const phase of ["errored", "aborted", "playing", "", "__proto__"]) {
    assert(!storyPassed(phase));
  }
});

Deno.test("static server: types by extension, and nothing it does not know runs", () => {
  assertEquals(contentTypeOf("iframe.html"), "text/html; charset=utf-8");
  assertEquals(contentTypeOf("a/B.JS"), "text/javascript; charset=utf-8");
  assertEquals(contentTypeOf("font.woff2"), "font/woff2");
  for (
    const name of ["x.exe", "noextension", "x.__proto__", "x.constructor", ""]
  ) {
    assertEquals(contentTypeOf(name), "application/octet-stream", name);
  }
});

Deno.test("static server: no request path leaves the served folder", () => {
  assertEquals(servedPath("/"), "index.html");
  assertEquals(servedPath("/sb-manager/runtime.js"), "sb-manager/runtime.js");
  assertEquals(servedPath("/a%20b.png"), "a b.png");
  assertEquals(servedPath("/./a//b"), "a/b");
  for (const escape of PATH_ESCAPES) {
    const path = servedPath(`/${escape}`);
    assert(path === undefined || !path.split("/").includes(".."), escape);
  }
  for (
    const hostile of [
      "/..",
      "/a/../../b",
      "/%2e%2e/x",
      "/%252e%252e/x",
      "/a\\b",
      "/C:/x",
      "/%00",
      "/%E0%A4%A",
    ]
  ) {
    assertEquals(servedPath(hostile), undefined, hostile);
  }
  assertEquals(servedPath("/" + "a".repeat(2_000)), undefined);
});

Deno.test("static server: serves files from its folder on 127.0.0.1 only", async () => {
  // A folder of its own with one page, served, then asked for a page, a missing file, a path
  // that leaves the folder and a write.
  const folder = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(`${folder}/index.html`, "<p>hello</p>");
    const server = serveFolder(
      new URL(`file:///${folder.replaceAll("\\", "/").replace(/^\//, "")}/`),
    );
    try {
      assert(server.url.startsWith("http://127.0.0.1:"));
      const page = await fetch(`${server.url}/`);
      assertEquals(
        page.headers.get("content-type"),
        "text/html; charset=utf-8",
      );
      assertEquals(await page.text(), "<p>hello</p>");
      const missing = await fetch(`${server.url}/missing.js`);
      assertEquals(missing.status, 404);
      await missing.body?.cancel();
      const escape = await fetch(`${server.url}/a%5Cb`);
      assertEquals(escape.status, 400);
      await escape.body?.cancel();
      const post = await fetch(`${server.url}/`, { method: "POST" });
      assertEquals(post.status, 405);
      await post.body?.cancel();
    } finally {
      await server.close();
    }
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("browser: Edge by its channel, or the Chromium a path names", () => {
  assertEquals(browserLaunch(undefined, true), {
    channel: "msedge",
    headless: true,
  });
  assertEquals(browserLaunch("  ", false), {
    channel: "msedge",
    headless: false,
  });
  assertEquals(browserLaunch(" C:/chrome.exe ", true), {
    executablePath: "C:/chrome.exe",
    headless: true,
  });
});

Deno.test("screenshots: names are the story id and theme, and reports say what differs", () => {
  // Names come only from story ids and the two themes.
  assertEquals(screenshotName("a--one", "dark"), "a--one.dark.png");
  assertEquals(screenshotName("../evil", "light"), undefined);
  assertEquals(
    Reflect.apply(screenshotName, undefined, ["a--one", "sepia"]),
    undefined,
  );
  const line = reportLine({
    name: "a--one.light.png",
    phase: "errored",
    comparison: {
      matches: false,
      sameSize: true,
      differentPixels: 12,
      differentShare: 0.012,
      changedTile: undefined,
    },
  });
  assertEquals(
    line,
    "a--one.light.png: DIFFERS from its baseline: 12 pixels (1.20%), story ERRORED",
  );
  assertEquals(
    reportLine({
      name: "x.dark.png",
      phase: "finished",
      comparison: undefined,
    }),
    "x.dark.png: no baseline",
  );
  assertEquals(
    reportLine({
      name: "x.dark.png",
      phase: "completed",
      comparison: {
        matches: false,
        sameSize: false,
        differentPixels: 0,
        differentShare: 1,
        changedTile: undefined,
      },
    }),
    "x.dark.png: DIFFERS from its baseline: a different size",
  );
});

Deno.test("frames: a run exactly one window long is measured, never read as endless", () => {
  // Three frames over exactly one second: two intervals in that second.
  assertEquals(frameStatistics([0, 500, 1_000])?.lowestFps, 2);
  assertEquals(frameStatistics(steady(61, 1_000 / 60))?.lowestFps, 60);
  for (const count of [2, 3, 61, 62, 181]) {
    const statistics = frameStatistics(steady(count, 1_000 / 60));
    assert(Number.isFinite(statistics?.lowestFps), String(count));
  }
  // A whole second with no frame at all reads as 0, the honest worst.
  const stalled = frameStatistics([
    ...steady(10, 10, 0),
    ...steady(10, 10, 3_000),
  ]);
  assertEquals(stalled?.lowestFps, 0);
});

Deno.test("probe: a reading passes only when it measured the budget's board, moving", () => {
  const budget = { limit: 60, kind: "min" as const };
  const moved = { blocks: PROBE_BLOCKS, panMoved: true, zoomMoved: true, rateSteady: true };
  assertEquals(budgetPasses(budget, 95, moved), true);
  assertEquals(budgetPasses(budget, 59.9, moved), false);
  assertEquals(budgetPasses(budget, 60, moved), true);
  assertEquals(budgetPasses(budget, 95, { ...moved, panMoved: false }), false);
  assertEquals(budgetPasses(budget, 95, { ...moved, zoomMoved: false }), false);
  // A reading taken while the display's rate moved, or was not read, is refused at any rate.
  assertEquals(budgetPasses(budget, 95, { ...moved, rateSteady: false }), false);
  assertEquals(budgetPasses(budget, 95, { ...moved, blocks: 1_000 }), false);
  assertEquals(
    budgetPasses(budget, 95, { ...moved, blocks: Number.NaN }),
    false,
  );
  assertEquals(budgetPasses(undefined, 95, moved), false);
  assertEquals(budgetPasses({ limit: 16, kind: "max" }, 12, moved), true);
  // The board link cards are measured at 1,000 cards (#417).
  assertEquals(
    budgetPasses(budget, 95, { ...moved, blocks: 1_000 }, 1_000),
    true,
  );
  assertEquals(
    budgetPasses(budget, 95, { ...moved, blocks: 999 }, 1_000),
    false,
  );
  for (
    const number of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))
  ) {
    assertEquals(budgetPasses(budget, number, moved), false, String(number));
  }
});

Deno.test("interaction tests: a run with no story files fails, never passes empty", () => {
  const state = (failed: number, unhandled: number, files: number) => ({
    getCountOfFailedTests: () => failed,
    getUnhandledErrors: () => Array.from({ length: unhandled }),
    getFiles: () => Array.from({ length: files }),
  });
  assertEquals(failuresOf(state(0, 0, 2)), 0);
  assertEquals(failuresOf(state(0, 0, 0)), 1);
  assertEquals(failuresOf(state(2, 1, 2)), 3);
});

Deno.test("interaction tests: a root typed in another casing is handed on as the disk spells it", () => {
  // The disk's casing, as Windows answers it, with backslashes (#1222).
  const disk = (path: string): string => {
    if (path.toLowerCase().startsWith("c:/users/x/d--source/")) {
      return `C:\\Users\\x\\D--Source\\${path.slice(21).replaceAll("/", "\\")}`.replace(
        /\\+$/,
        "",
      );
    }
    throw new Deno.errors.NotFound(path);
  };
  assertEquals(pathOnDisk("c:/users/x/d--source/repo/", disk), "C:/Users/x/D--Source/repo/");
  assertEquals(pathOnDisk("C:/Users/x/D--Source/repo/", disk), "C:/Users/x/D--Source/repo/");
  assertEquals(
    pathOnDisk("c:/users/x/d--source/repo/storybook/configuration", disk),
    "C:/Users/x/D--Source/repo/storybook/configuration",
  );
});

Deno.test("interaction tests: a root the disk cannot resolve is kept, never a crash", () => {
  const refuses = (path: string): string => {
    throw new Deno.errors.NotFound(path);
  };
  assertEquals(pathOnDisk("C:/gone/repo/", refuses), "C:/gone/repo/");
  // Hostile names pass through untouched: nothing is evaluated or joined.
  assertEquals(pathOnDisk("C:/__proto__/<script>/", refuses), "C:/__proto__/<script>/");
  assertEquals(pathOnDisk("", refuses), "");
  // A long path's prefix is dropped, and a drive root keeps its slash.
  assertEquals(pathOnDisk("c:/repo/", () => "\\\\?\\C:\\Repo"), "C:/Repo/");
  assertEquals(pathOnDisk("c:/", () => "C:\\"), "C:/");
  assertEquals(pathOnDisk("/", () => "/"), "/");
});

Deno.test("interaction tests: the real runner's root names the checkout as the disk spells it", () => {
  const here = new URL("../../", import.meta.url);
  const typed = decodeURIComponent(here.pathname).replace(/^\/([A-Za-z]:)/, "$1");
  const upper = typed.toUpperCase();
  const resolved = pathOnDisk(upper, Deno.realPathSync);
  // Either casing resolves to the same spelling on a case-insensitive disk; on one that is
  // case-sensitive the upper-cased path does not exist and is kept as typed.
  if (resolved !== upper) {
    assertEquals(resolved, pathOnDisk(typed, Deno.realPathSync));
  }
  assert(pathOnDisk(typed, Deno.realPathSync).endsWith("/"));
});

Deno.test("interaction tests: tagged stories also run at 1.5 and 2, each project named apart", () => {
  assertEquals([...PIXEL_RATIOS], [1.5, 2]);
  assertEquals(PIXEL_RATIO_TAG, "pixel-ratios");
  assertEquals(projectName("light", 1), "stories in light");
  assertEquals(projectName("dark", 1.5), "stories in dark at 1.5x");
  const names = (["light", "dark"] as const).flatMap((theme) =>
    [1, ...PIXEL_RATIOS].map((ratio) => projectName(theme, ratio))
  );
  assertEquals(new Set(names).size, names.length);
});

Deno.test("screenshots: an unreadable baseline or a story that timed out fails the run", () => {
  // A baseline the reader refuses differs; it never stops the run or passes as a match.
  const unreadable = {
    name: "a--one.dark.png",
    phase: "completed",
    comparison: "unreadable" as const,
  };
  assertEquals(
    reportLine(unreadable),
    "a--one.dark.png: DIFFERS from its baseline: the baseline is not a PNG this reader takes",
  );
  assertEquals(pictureFailed(unreadable), true);
  const timedOut = {
    name: "a--one.dark.png",
    phase: "timed out",
    comparison: undefined,
  };
  assertEquals(
    reportLine(timedOut),
    "a--one.dark.png: no baseline, story TIMED OUT",
  );
  assertEquals(pictureFailed(timedOut), true);
  assertEquals(
    pictureFailed({
      name: "a--one.dark.png",
      phase: "finished",
      comparison: undefined,
    }),
    false,
  );
  const matching = {
    matches: true,
    sameSize: true,
    differentPixels: 0,
    differentShare: 0,
    changedTile: undefined,
  };
  assertEquals(
    pictureFailed({
      name: "x.light.png",
      phase: "completed",
      comparison: matching,
    }),
    false,
  );
  const differing = { ...matching, matches: false };
  assertEquals(
    pictureFailed({
      name: "x.light.png",
      phase: "completed",
      comparison: differing,
    }),
    true,
  );
});

/**
 * A page whose calls do nothing, with the given calls replaced.
 */
function fakePage(calls: Partial<PlaywrightPage>): PlaywrightPage {
  const nothing = () => Promise.resolve();
  return {
    goto: nothing,
    waitForFunction: nothing,
    evaluate: <Result>() => Promise.reject<Result>(new Error("not scripted")),
    screenshot: () => Promise.resolve(new Uint8Array()),
    mouse: { move: nothing, down: nothing, up: nothing, wheel: nothing },
    keyboard: { down: nothing, up: nothing },
    on: () => {},
    close: nothing,
    ...calls,
  };
}

/**
 * A page that behaves as scripted: stories named in `dies` kill it (its `goto` fails and every
 * later call throws), the others finish and give a picture named for the story.
 */
function scriptedPage(
  log: string[],
  number: number,
  dies: readonly string[],
): PlaywrightPage {
  // A page that died stays dead: every call after the crash fails, as a crashed tab's do.
  let url = "";
  let dead = false;
  const fail = (): never => {
    throw new Error("page.screenshot: Target crashed");
  };
  return fakePage({
    goto: (to: string) => {
      if (dead) return Promise.reject(new Error("Target crashed"));
      url = to;
      log.push(`page ${number} opens ${to}`);
      if (dies.some((id) => to.includes(`id=${id}&`))) {
        dead = true;
        return Promise.reject(new Error("page.goto: Target crashed"));
      }
      return Promise.resolve();
    },
    waitForFunction: () => dead ? Promise.reject(new Error("Target crashed")) : Promise.resolve(),
    evaluate: <Result>(script: string) => Promise.resolve<Result>(JSON.parse(storyAnswer(script))),
    screenshot: () =>
      dead ? Promise.resolve().then(fail) : Promise.resolve(new TextEncoder().encode(url)),
    close: () => {
      log.push(`page ${number} closed`);
      return dead ? Promise.reject(new Error("already crashed")) : Promise.resolve();
    },
  });
}

Deno.test("screenshots: a story whose page crashes is reported failed and the run goes on", async () => {
  const log: string[] = [];
  let opened = 0;
  const context = {
    newPage: () => Promise.resolve(scriptedPage(log, ++opened, ["b--two"])),
  };
  const kept: string[] = [];
  const reports = await captureEach(
    context,
    ["a--one", "b--two", "c--three", "d--four"],
    (id) => `${id}.light.png`,
    (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
    (name, _picture, phase) => {
      kept.push(name);
      return Promise.resolve({ name, phase, comparison: undefined });
    },
  );
  // Every story is in the report; the crashed one has no picture and fails the run.
  assertEquals(reports.map((report) => report.name), [
    "a--one.light.png",
    "b--two.light.png",
    "c--three.light.png",
    "d--four.light.png",
  ]);
  assertEquals(kept, [
    "a--one.light.png",
    "c--three.light.png",
    "d--four.light.png",
  ]);
  assertEquals(reports.map(pictureFailed), [false, true, false, false]);
  assertEquals(reports[1]?.phase, "timed out");
  // The dead page was replaced before the next story, and the others share one page.
  assert(log.includes("page 1 closed"));
  assert(
    log.some((line) => line.startsWith("page 2 opens") && line.includes("c--three")),
  );
  assertEquals(opened, 2);
});

Deno.test("screenshots: a page that dies under the picture, not the story, is reported crashed", async () => {
  const page = fakePage({
    evaluate: <Result>(script: string) => Promise.resolve<Result>(JSON.parse(storyAnswer(script))),
    screenshot: () => Promise.reject(new Error("Target crashed")),
  });
  const shot = await captureStory(
    page,
    "http://127.0.0.1:1/iframe.html?id=a--one",
  );
  assertEquals(shot, { phase: CRASHED_PHASE, picture: undefined });
  assertEquals(
    pictureFailed({ name: "a.png", phase: shot.phase, comparison: undefined }),
    true,
  );
  assertEquals(
    reportLine({ name: "a.png", phase: shot.phase, comparison: undefined }),
    "a.png: no baseline, story CRASHED",
  );
});

Deno.test("screenshots: a page is replaced every PAGE_STORIES stories, ids that are not stories are skipped", async () => {
  const log: string[] = [];
  let opened = 0;
  const context = {
    newPage: () => Promise.resolve(scriptedPage(log, ++opened, [])),
  };
  const ids = Array.from(
    { length: PAGE_STORIES * 2 + 1 },
    (_, index) => `s--n${index}`,
  );
  const reports = await captureEach(
    context,
    [...ids, "../escape"],
    (id) => id.startsWith("s--") ? `${id}.dark.png` : undefined,
    (id) => storyUrl("http://127.0.0.1:1/", id, "dark"),
    (name, picture, phase) =>
      Promise.resolve({
        name,
        phase,
        comparison: picture.length > 0 ? undefined : "unreadable",
      }),
  );
  assertEquals(reports.length, ids.length);
  assertEquals(reports.some(pictureFailed), false);
  // Three pages for 201 stories: the third is replaced after the second's hundredth.
  assertEquals(opened, 3);
  assertEquals(log.filter((line) => line.endsWith("closed")).length, 3);
});

/**
 * The viewport a project's stories ask Storybook for, read the way Storybook reads it: the
 * `viewport` global's value names one of the `viewport` parameter's options, whose styles give
 * a width and a height in pixels.
 */
function askedViewport(theme: "light" | "dark", ratio: number) {
  const options = storybookOptions(theme, ratio, "configuration/");
  const globals: unknown = options["initialGlobals"];
  assert(typeof globals === "object" && globals !== null);
  const viewport: unknown = Reflect.get(globals, "viewport");
  assertEquals(viewport, STORY_VIEWPORT_GLOBAL);
  const named = Object.entries(STORY_VIEWPORT_PARAMETER.options).find(([key]) =>
    key === STORY_VIEWPORT_GLOBAL.value
  );
  assert(named !== undefined, "the global names one of the parameter's viewports");
  const { width, height } = named[1].styles;
  return {
    width: Number.parseInt(width, 10),
    height: Number.parseInt(height, 10),
  };
}

Deno.test("interaction tests: every story asks for the size its page opened at, at every ratio (#1403)", () => {
  // A story that asks for another size resizes the page, which at 1.5x and 2x can wait minutes.
  for (const theme of ["light", "dark"] as const) {
    for (const ratio of [1, ...PIXEL_RATIOS]) {
      assertEquals(askedViewport(theme, ratio), { ...STORY_VIEWPORT });
      const options = storybookOptions(theme, ratio, "configuration/");
      assertEquals(Reflect.get(options, "configDir"), "configuration/");
      assertEquals(
        Reflect.get(options, "tags"),
        ratio === 1 ? undefined : { include: [PIXEL_RATIO_TAG] },
      );
    }
  }
  // Storybook's own default, the size the stories were written at; whole pixels, nothing empty.
  assertEquals({ ...STORY_VIEWPORT }, { width: 1200, height: 900 });
  assert(Number.isInteger(STORY_VIEWPORT.width) && STORY_VIEWPORT.width > 0);
  assert(Number.isInteger(STORY_VIEWPORT.height) && STORY_VIEWPORT.height > 0);
});

Deno.test("interaction tests: a hosted runner skips only the drawn pixel readings, and only at 1.5x and 2x", () => {
  for (const ratio of [1, ...PIXEL_RATIOS]) {
    const tags = (hosted: boolean) =>
      Reflect.get(storybookOptions("dark", ratio, "configuration/", "en", hosted), "tags");
    const others = { include: [PIXEL_RATIO_TAG] };
    // At a ratio of 1 every story runs everywhere; the reference machine skips nothing at any ratio.
    assertEquals(tags(false), ratio === 1 ? undefined : others);
    assertEquals(tags(true), ratio === 1 ? undefined : { ...others, skip: [DRAWN_PIXELS_TAG] });
  }
});

Deno.test("interaction tests: the run's viewport cannot be mistaken for another or changed", () => {
  // Storybook merges its own viewports under the parameter's options, so a key of its own (or an
  // object's built-in name) would shadow or be shadowed by another size.
  const storybookKeys = ["mobile1", "mobile2", "tablet", "desktop"];
  assertEquals(Object.keys(STORYBOOK_VIEWPORTS), storybookKeys);
  assert(!storybookKeys.includes(STORY_VIEWPORT_KEY));
  for (const word of PROTOTYPE_WORDS) assert(STORY_VIEWPORT_KEY !== word);
  // The toolbar's menu keeps Storybook's own sizes, with the run's last.
  assertEquals(Object.keys(STORY_VIEWPORT_PARAMETER.options), [
    ...storybookKeys,
    STORY_VIEWPORT_KEY,
  ]);
  assert(Object.isFrozen(STORYBOOK_VIEWPORTS));
  assertEquals(STORY_VIEWPORT_GLOBAL.isRotated, false);
  // Frozen, so no story or script can move the size the pages open at.
  assert(Object.isFrozen(STORY_VIEWPORT));
  assert(Object.isFrozen(STORY_VIEWPORT_PARAMETER));
  assert(Object.isFrozen(STORY_VIEWPORT_GLOBAL));
  // An unknown theme or ratio still asks for the same size; a hostile folder is passed on as text.
  for (const ratio of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const options = storybookOptions("dark", ratio, "../__proto__/");
    assertEquals(Reflect.get(options, "initialGlobals"), {
      theme: "dark",
      viewport: STORY_VIEWPORT_GLOBAL,
      language: "en",
    });
    assertEquals(Reflect.get(options, "configDir"), "../__proto__/");
  }
});

/**
 * A clock the test moves by hand, past its deadline once `now` is above 100.
 */
function handClock(): { clock: RunClock; set: (time: number) => void } {
  let time = 0;
  return { clock: { deadline: 100, now: () => time }, set: (next) => void (time = next) };
}

const DIFFERENT: ComparisonResult = {
  matches: false,
  sameSize: true,
  differentPixels: 9,
  differentShare: 0.01,
  changedTile: undefined,
};

Deno.test("screenshots: past the time limit no story is opened, each is listed as not reached and fails the run", async () => {
  const log: string[] = [];
  let opened = 0;
  const context = { newPage: () => Promise.resolve(scriptedPage(log, ++opened, [])) };
  const { clock, set } = handClock();
  set(101);
  const reports = await captureEach(
    context,
    ["a--one", "b--two"],
    (id) => `${id}.light.png`,
    (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
    (name, _picture, phase) => Promise.resolve({ name, phase, comparison: undefined }),
    undefined,
    clock,
  );
  assertEquals(reports.map((report) => report.phase), [UNREACHED_PHASE, UNREACHED_PHASE]);
  assertEquals(reports.map(pictureFailed), [true, true]);
  // The one page the run opened for itself opened no story ("opens" is the page's goto log).
  assert(!log.some((line) => line.includes("opens")));
});

Deno.test("screenshots: a clock that runs out mid-run reports the stories after it as not reached, and the ones before as taken", async () => {
  const context = { newPage: () => Promise.resolve(scriptedPage([], 1, [])) };
  const { clock, set } = handClock();
  const reports = await captureEach(
    context,
    ["a--one", "b--two", "c--three"],
    (id) => `${id}.light.png`,
    (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
    (name, _picture, phase) => {
      // The first story takes the time that is left.
      set(150);
      return Promise.resolve({ name, phase, comparison: undefined });
    },
    undefined,
    clock,
  );
  assertEquals(reports.map((report) => report.phase), [
    reports[0]?.phase,
    UNREACHED_PHASE,
    UNREACHED_PHASE,
  ]);
  assert(reports[0]?.phase !== UNREACHED_PHASE);
});

Deno.test("screenshots: a retry the time limit cuts short keeps the try before it, with its difference", async () => {
  const context = { newPage: () => Promise.resolve(scriptedPage([], 1, [])) };
  const { clock, set } = handClock();
  const reports = await captureWithRetries(
    context,
    ["a--one"],
    (id) => `${id}.light.png`,
    (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
    (name, _picture, phase) => {
      // The picture differs on the first try, and the time runs out before the second.
      set(150);
      return Promise.resolve({ name, phase, comparison: DIFFERENT });
    },
    undefined,
    clock,
  );
  assertEquals(reports.length, 1);
  assertEquals(reports[0]?.comparison, DIFFERENT);
  assertEquals(reports[0]?.tries, undefined);
  assert(reports[0]?.phase !== UNREACHED_PHASE);
  assert(pictureFailed(reports[0] ?? { name: "", phase: UNREACHED_PHASE, comparison: undefined }));
});

Deno.test("screenshots: the count line gives not reached its own count and the report line its own words", () => {
  const reports = [
    { name: "a--one.light.png", phase: UNREACHED_PHASE, comparison: undefined },
    { name: "b--two.light.png", phase: "finished", comparison: DIFFERENT },
  ];
  assertEquals(
    reportLine(reports[0] ?? { name: "", phase: "", comparison: undefined }),
    "a--one.light.png: NOT REACHED, the time limit ended the run before this story",
  );
  const line = countLine(reports);
  assert(line.endsWith("0 have no baseline, 1 failed or differ, 1 not reached"), line);
});

Deno.test("screenshots: the passes share one clock, so a run past its limit lists every story of every pass exactly once", async () => {
  // A browser with no page behind it: an expired clock must never ask it for a story.
  const opened: string[] = [];
  const context = {
    newPage: () => Promise.resolve(scriptedPage(opened, 1, [])),
    addInitScript: () => Promise.resolve(),
    newCDPSession: () => Promise.reject(new Error("not used")),
    close: () => Promise.resolve(),
  };
  const browser = {
    newContext: () => Promise.resolve(context),
    newBrowserCDPSession: () => Promise.reject(new Error("not used")),
    version: () => "test",
    close: () => Promise.resolve(),
  };
  const { clock, set } = handClock();
  set(101);
  const keep = { update: false, filtered: true, unsteady: new Set<string>() };
  // Two themes of the normal pass, then two of the forced-colors pass, in that order.
  const reports = await capturePasses(
    browser,
    "http://127.0.0.1:1/",
    { ids: ["a--one", "b--two"], forced: ["b--two"] },
    keep,
    clock,
  );
  assertEquals(reports.map((report) => report.name), [
    "a--one.light.png",
    "b--two.light.png",
    "a--one.dark.png",
    "b--two.dark.png",
    "b--two.light.forced.png",
    "b--two.dark.forced.png",
  ]);
  // Every story of every pass is listed once as not reached, and none was opened.
  assert(reports.every((report) => report.phase === UNREACHED_PHASE));
  assertEquals(opened.filter((line) => line.includes("opens")), []);
});
