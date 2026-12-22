/**
 * @module
 * The CPU profile of the chat's expand press over the 10,000 block board (#3169): the browser's
 * profiler runs around the press alone, and the functions that spent the most time themselves are
 * printed with the first frame and the longest task the press read, so the cost over
 * `chat.expand.first-frame` can be traced to a function. `--headed` shows the window and
 * `--cpu-slowdown=4` slows the processor. `--trace` records the browser's timeline instead and
 * prints where the main thread's time went by kind of event (style, layout, paint) and what ran
 * inside each long task. It enforces nothing; the budget row is read by
 * `deno task storybook:perf --dock`.
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError } from "../../packages/validation/errors.ts";
import { CHAT_DOCK_STORY, measureExpand } from "./chatDockProbe.ts";
import { callersOf, selfTimes } from "./cpuProfileSummary.ts";
import { cpuSlowdownOf, probeSession } from "./performanceProbe/probeSetup.ts";
import { launchSwitches } from "./probeFacts.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser, type PlaywrightPage } from "./storybookPackages.ts";
import { measureStoryOf } from "./storyMeasures.ts";
import { storyIds } from "./storyPages.ts";
import type { ProtocolSession } from "./memoryProbe.ts";
import { longTasks, traceTimes } from "./typingProfile.ts";

/**
 * The profile the browser answers when the profiler stops, or undefined when it answers none.
 */
function profileOf(stopped: unknown): unknown {
  return typeof stopped === "object" && stopped !== null
    ? Reflect.get(stopped, "profile")
    : undefined;
}

/**
 * Runs the press under the browser's CPU profiler and prints the functions by self time and the
 * callers of the top five.
 */
async function printProfile(
  page: PlaywrightPage,
  session: ProtocolSession,
  url: string,
  ids: readonly string[],
): Promise<void> {
  // The profiler runs around the press alone, so nothing before it is in the profile.
  let profile: unknown;
  const reading = await measureStoryOf(
    page,
    url,
    ids,
    CHAT_DOCK_STORY,
    (opened) =>
      measureExpand(opened, false, async (press) => {
        await session.send("Profiler.enable");
        await session.send("Profiler.setSamplingInterval", { interval: 100 });
        await session.send("Profiler.start");
        const result = await press();
        profile = profileOf(await session.send("Profiler.stop"));
        return result;
      }),
  );
  if (reading === null) {
    throw new InvalidOperationError({ message: `the build has no story ${CHAT_DOCK_STORY}` });
  }
  printLine(`expand: first frame ${reading.first} ms, longest task ${reading.longest} ms`);
  printLine("self time in milliseconds over the press and the second after it:");
  const rows = selfTimes(profile);
  for (const row of rows) {
    printLine(`  ${row.milliseconds.toFixed(1).padStart(8)}  ${row.name} ${row.where}`);
  }
  for (const row of rows.slice(0, 5)) {
    printLine(`callers of ${row.name}:`);
    for (const chain of callersOf(profile, row.name)) {
      printLine(`  ${chain.milliseconds.toFixed(1).padStart(8)}  ${chain.chain.join(" < ")}`);
    }
  }
}

/**
 * Records the browser's timeline around `press` and answers every event it reported.
 */
async function recordTimeline(
  session: ProtocolSession,
  press: () => Promise<unknown>,
): Promise<unknown[]> {
  const listen: unknown = Reflect.get(session, "on");
  if (typeof listen !== "function") return [];
  const events: unknown[] = [];
  let finished: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    finished = resolve;
  });
  Reflect.apply(listen, session, ["Tracing.dataCollected", (payload: unknown) => {
    const value = typeof payload === "object" && payload !== null
      ? Reflect.get(payload, "value")
      : undefined;
    if (Array.isArray(value)) events.push(...value);
  }]);
  Reflect.apply(listen, session, ["Tracing.tracingComplete", () => finished()]);
  await session.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline," +
      "disabled-by-default-devtools.timeline.invalidationTracking,v8,cc",
    transferMode: "ReportEvents",
  });
  await press();
  await session.send("Tracing.end");
  await done;
  return events;
}

/**
 * The style recalculations over a millisecond: each one's length, the elements it covered and the
 * invalidations the browser tracked before it, by selector and reason.
 */
function printStyleWork(events: readonly unknown[]): void {
  // First each recalculation of a millisecond or more, then the invalidations counted by reason.
  const reasons = new Map<string, number>();
  for (const event of events) {
    if (typeof event !== "object" || event === null) continue;
    if (Reflect.get(event, "name") === "UpdateLayoutTree") {
      const duration = Reflect.get(event, "dur");
      const args: unknown = Reflect.get(event, "args");
      const count = typeof args === "object" && args !== null
        ? Reflect.get(args, "elementCount")
        : undefined;
      if (typeof duration === "number" && duration >= 1000) {
        printLine(`style recalculation ${(duration / 1000).toFixed(2)} ms over ${count} elements`);
      }
    }
    const name: unknown = Reflect.get(event, "name");
    if (
      name !== "StyleRecalcInvalidationTracking" && name !== "ScheduleStyleInvalidationTracking"
    ) {
      continue;
    }
    const args: unknown = Reflect.get(event, "args");
    const data = typeof args === "object" && args !== null ? Reflect.get(args, "data") : undefined;
    if (typeof data !== "object" || data === null) continue;
    const key = `${String(name)} ${String(Reflect.get(data, "reason"))} ${
      String(
        Reflect.get(data, "invalidationSet") ?? Reflect.get(data, "invalidatedSelectorId") ?? "",
      )
    } ${String(Reflect.get(data, "nodeName") ?? "")}`;
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  for (const [key, count] of [...reasons].sort((one, other) => other[1] - one[1]).slice(0, 15)) {
    printLine(`  ${String(count).padStart(6)}  ${key}`);
  }
}

/**
 * Runs the press under the browser's timeline trace and prints each thread's time by kind of event,
 * what ran inside each long task and the style work.
 */
async function printTrace(
  page: PlaywrightPage,
  session: ProtocolSession,
  url: string,
  ids: readonly string[],
): Promise<void> {
  // The timeline is recorded around the press alone; what it reported is read after the story ends.
  const traced = await measureStoryOf(page, url, ids, CHAT_DOCK_STORY, async (opened) => {
    let events: unknown[] = [];
    const reading = await measureExpand(opened, false, async (press) => {
      events = await recordTimeline(session, press);
      return undefined;
    });
    return { reading, events };
  });
  if (traced === null) {
    throw new InvalidOperationError({ message: `the build has no story ${CHAT_DOCK_STORY}` });
  }
  printLine(`expand under the trace: first frame ${traced.reading.first} ms`);
  printLine("time by thread and event over the press and the second after it, in milliseconds:");
  for (const row of traceTimes(traced.events, 1)) {
    printLine(`  ${String(row.ms).padStart(8)}  ${row.name}`);
  }
  for (const task of longTasks(traced.events)) {
    printLine(`long task ${task.ms} ms:`);
    for (const inside of task.inside) {
      printLine(`  ${String(inside.ms).padStart(8)}  ${inside.name}`);
    }
    for (const call of task.calls) printLine(`  ${String(call.ms).padStart(8)}  call ${call.name}`);
  }
  printStyleWork(traced.events);
}

/**
 * The page script that records what changes the inline style of the root element during the press:
 * each `setProperty` and `removeProperty` on it with the stack that called, and the attribute's
 * values, so the change that makes the whole document recalculate its style is named.
 */
const ROOT_STYLE_WATCH = `(() => {
  const root = document.documentElement;
  const log = [];
  globalThis.__rootStyleLog = log;
  const proto = CSSStyleDeclaration.prototype;
  for (const name of ["setProperty", "removeProperty"]) {
    const original = proto[name];
    proto[name] = function (...args) {
      if (this === root.style) log.push({ call: name, args: args.slice(0, 2), stack: new Error().stack.split("\\n").slice(2, 7).join(" | ") });
      return original.apply(this, args);
    };
  }
  new MutationObserver((records) => {
    for (const record of records) log.push({ attribute: record.attributeName, old: record.oldValue, now: root.getAttribute(record.attributeName) });
  }).observe(root, { attributes: true, attributeOldValue: true });
})()`;

/**
 * Runs the press with the root element's style watched and prints each change to it.
 */
async function printRootStyle(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): Promise<void> {
  const read = await measureStoryOf(page, url, ids, CHAT_DOCK_STORY, async (opened) => {
    let log: unknown;
    await measureExpand(opened, false, async (press) => {
      await opened.evaluate(ROOT_STYLE_WATCH);
      const result = await press();
      log = await opened.evaluate("globalThis.__rootStyleLog");
      return result;
    });
    return log;
  });
  printLine(JSON.stringify(read, null, 2));
}

if (import.meta.main) {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  const server = serveFolder(build);
  const browser = await launchBrowser(!Deno.args.includes("--headed"), launchSwitches(Deno.args));
  try {
    const { page, session } = await probeSession(browser, cpuSlowdownOf(Deno.args));
    if (Deno.args.includes("--root-style")) await printRootStyle(page, server.url, ids);
    else if (Deno.args.includes("--trace")) await printTrace(page, session, server.url, ids);
    else await printProfile(page, session, server.url, ids);
  } finally {
    await browser.close();
    await server.close();
  }
  Deno.exit(0);
}
