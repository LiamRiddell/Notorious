/**
 * @module
 * Where the long frames of a zoom go (#2834): zooms one 10,000 block board under the browser's CPU
 * profiler while the page records every frame's start, then splits the profile's samples between
 * the frames longer than `--long` milliseconds (30 unless given) and the rest, and prints each
 * group's functions by self time per frame, with the share of garbage collection, other native
 * work and idle. A long frame that shows script, a form redraw or the garbage collector says so by
 * its functions; one that shows (idle) or (program) waits on the GPU or the compositor. Run it
 * against a Storybook built with `STORYBOOK_READABLE_BUILD=1`. `--board=stickies` (the default) or
 * any other entry of BESIDE_BOARDS, `--cpu-slowdown=4`, `--headed`.
 */
import { printLine } from "../../tools/printing.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";
import { BESIDE_BOARDS, cpuSlowdownOf, probeSession } from "./performanceProbe/probeSetup.ts";
import { measureStyledStory } from "./performanceProbe/storyReports.ts";
import { START_RECORDING, STOP_RECORDING } from "./probeGestures.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { storyIds } from "./storyPages.ts";

/**
 * The value of a `--name=value` argument, or the fallback.
 */
function argument(name: string, fallback: string): string {
  const found = Deno.args.find((one) => one.startsWith(`--${name}=`));
  return found === undefined ? fallback : found.slice(name.length + 3);
}

/**
 * A profile's samples as `[time in milliseconds, function]`, in order.
 */
function timedSamples(profile: unknown): { start: number; samples: [number, string][] } {
  // A profile that cannot be read has no samples.
  const none: [number, string][] = [];
  const empty = { start: 0, samples: none };
  if (typeof profile !== "object" || profile === null) return empty;
  const nodes: unknown = Reflect.get(profile, "nodes");
  const ids: unknown = Reflect.get(profile, "samples");
  const deltas: unknown = Reflect.get(profile, "timeDeltas");
  const start: unknown = Reflect.get(profile, "startTime");
  if (!Array.isArray(nodes) || !Array.isArray(ids) || !Array.isArray(deltas)) return empty;
  if (typeof start !== "number") return empty;
  const names = new Map<unknown, string>();
  for (const node of nodes) {
    const frame: unknown = typeof node === "object" && node !== null
      ? Reflect.get(node, "callFrame")
      : undefined;
    const name: unknown = typeof frame === "object" && frame !== null
      ? Reflect.get(frame, "functionName")
      : undefined;
    const url: unknown = typeof frame === "object" && frame !== null
      ? Reflect.get(frame, "url")
      : undefined;
    const line: unknown = typeof frame === "object" && frame !== null
      ? Reflect.get(frame, "lineNumber")
      : undefined;
    const label = typeof name === "string" && name !== "" ? name : "(anonymous)";
    const where = typeof url === "string" && url !== "" ? ` ${url.split("/").at(-1)}:${line}` : "";
    if (typeof node === "object" && node !== null) {
      names.set(Reflect.get(node, "id"), label + where);
    }
  }
  let at = start / 1_000;
  const samples: [number, string][] = [];
  for (const [index, id] of ids.entries()) {
    const delta: unknown = deltas[index];
    at += (typeof delta === "number" ? delta : 0) / 1_000;
    samples.push([at, names.get(id) ?? "(unknown)"]);
  }
  return { start: start / 1_000, samples };
}

/**
 * Prints the functions of `samples` by self time, per frame, at most `most`.
 */
function printGroup(title: string, samples: readonly [number, string, number][], frames: number) {
  const spent = new Map<string, number>();
  for (const [, name, duration] of samples) spent.set(name, (spent.get(name) ?? 0) + duration);
  const rows = [...spent.entries()].sort((one, other) => other[1] - one[1]).slice(0, 14);
  printLine(`${title} (${frames} frames), self milliseconds per frame:`);
  for (const [name, total] of rows) {
    printLine(`  ${(total / Math.max(1, frames)).toFixed(2).padStart(7)}  ${name}`);
  }
}

/**
 * One trace event, the fields a summary reads.
 */
interface TraceEvent {
  readonly name: string;
  readonly ph: string;
  readonly ts: number;
  readonly dur: number;
  readonly pid: number;
  readonly tid: number;
  readonly thread: string;
}

/**
 * The complete events of a trace with the name of the thread each ran on.
 */
function traceEvents(raw: readonly unknown[]): TraceEvent[] {
  // The name of each thread first, then each complete event with the thread it ran on.
  const threads = new Map<string, string>();
  for (const event of raw) {
    if (typeof event !== "object" || event === null) continue;
    if (Reflect.get(event, "ph") !== "M" || Reflect.get(event, "name") !== "thread_name") continue;
    const args: unknown = Reflect.get(event, "args");
    const name: unknown = typeof args === "object" && args !== null
      ? Reflect.get(args, "name")
      : "";
    threads.set(`${Reflect.get(event, "pid")}:${Reflect.get(event, "tid")}`, String(name));
  }
  const events: TraceEvent[] = [];
  for (const event of raw) {
    if (typeof event !== "object" || event === null) continue;
    const dur: unknown = Reflect.get(event, "dur");
    const ts: unknown = Reflect.get(event, "ts");
    if (Reflect.get(event, "ph") !== "X" || typeof dur !== "number" || typeof ts !== "number") {
      continue;
    }
    const pid = Number(Reflect.get(event, "pid"));
    const tid = Number(Reflect.get(event, "tid"));
    events.push({
      name: String(Reflect.get(event, "name")),
      ph: "X",
      ts: ts / 1_000,
      dur: dur / 1_000,
      pid,
      tid,
      thread: threads.get(`${pid}:${tid}`) ?? "?",
    });
  }
  return events;
}

/**
 * Prints, for the long frames and the rest, the milliseconds per frame each thread spent in each
 * event name, the busiest names first.
 */
function traceReport(
  raw: readonly unknown[],
  frames: readonly number[],
  offset: number,
  longMs: number,
) {
  // Each frame is a window of time; a long one is longer than `longMs`.
  const events = traceEvents(raw);
  const windows: { from: number; to: number; long: boolean }[] = [];
  for (let at = 1; at < frames.length; at++) {
    const from = (frames[at - 1] ?? 0) + offset;
    const to = (frames[at] ?? 0) + offset;
    windows.push({ from, to, long: to - from > longMs });
  }
  for (const long of [true, false]) {
    const chosen = windows.filter((one) => one.long === long);
    const spent = new Map<string, number>();
    for (const window of chosen) {
      for (const event of events) {
        const over = Math.min(window.to, event.ts + event.dur) - Math.max(window.from, event.ts);
        if (over <= 0) continue;
        const key = `${event.thread} ${event.name}`;
        spent.set(key, (spent.get(key) ?? 0) + over);
      }
    }
    const rows = [...spent.entries()].sort((one, other) => other[1] - one[1]).slice(0, 22);
    printLine(
      `${
        long ? "long" : "other"
      } frames (${chosen.length}), events by thread, milliseconds per frame:`,
    );
    for (const [key, total] of rows) {
      printLine(`  ${(total / Math.max(1, chosen.length)).toFixed(2).padStart(7)}  ${key}`);
    }
  }
}

/**
 * Splits the profile's samples between the long frames and the rest and prints both.
 */
function report(profile: unknown, frames: readonly number[], offset: number, longMs: number) {
  // The samples, each with the time it was taken at, then one window of time for each frame.
  const { start, samples } = timedSamples(profile);
  const windows: { from: number; to: number; long: boolean }[] = [];
  for (let at = 1; at < frames.length; at++) {
    const from = (frames[at - 1] ?? 0) + offset;
    const to = (frames[at] ?? 0) + offset;
    windows.push({ from, to, long: to - from > longMs });
  }
  const long: [number, string, number][] = [];
  const short: [number, string, number][] = [];
  let previous = start;
  let cursor = 0;
  for (const [time, name] of samples) {
    const duration = time - previous;
    previous = time;
    while (cursor < windows.length && (windows[cursor]?.to ?? 0) < time) cursor++;
    const window = windows[cursor];
    if (window === undefined || time < window.from) continue;
    (window.long ? long : short).push([time, name, duration]);
  }
  const longCount = windows.filter((one) => one.long).length;
  const gaps = windows.map((one) => one.to - one.from).sort((one, other) => one - other);
  const p95 = gaps[Math.floor(gaps.length * 0.95)] ?? 0;
  printLine(
    `frames ${windows.length}, longer than ${longMs} ms: ${longCount}, p95 ${p95.toFixed(1)} ms, ` +
      `longest ${(gaps.at(-1) ?? 0).toFixed(1)} ms`,
  );
  printGroup("long frames", long, longCount);
  printGroup("other frames", short, windows.length - longCount);
}

/**
 * The style rules `--hide=<name>` adds before the zoom, each taking one part of the page out of
 * what the browser draws, so the zoom's frames with and without it can be read side by side.
 */
const HIDDEN: Readonly<Record<string, string>> = Object.freeze({
  none: "",
  grid: "html body .nui-canvas { background-image: none !important; }",
  banner: ".nui-banner-slot { display: none !important; }",
  glass: ".nui-glass, .nui-glass-strong { display: none !important; }",
  blur: "* { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }",
  shadows: "* { box-shadow: none !important; }",
});

/**
 * Adds the rule of `--hide` to the page and says how many elements it reaches, or does nothing.
 */
async function hideParts(
  page: { evaluate<Result>(script: string): Promise<Result> },
): Promise<void> {
  const rule = HIDDEN[argument("hide", "none")] ?? "";
  if (rule === "") return;
  const reached = await page.evaluate<number>(`(() => {
    const style = document.createElement("style");
    style.textContent = ${JSON.stringify(rule)};
    document.head.appendChild(style);
    return style.sheet?.cssRules.length ?? 0;
  })()`);
  printLine(`hidden ${argument("hide", "none")}: ${reached} rules`);
}

/**
 * Prints one line for a plain run: how many frames, how many are longer than `longMs`, the p95 and
 * the longest, as the page drew them with no profiler or trace running.
 */
function summary(frames: readonly number[], longMs: number): void {
  const gaps: number[] = [];
  for (let at = 1; at < frames.length; at++) gaps.push((frames[at] ?? 0) - (frames[at - 1] ?? 0));
  gaps.sort((one, other) => one - other);
  const long = gaps.filter((gap) => gap > longMs).length;
  const p95 = gaps[Math.floor(gaps.length * 0.95)] ?? 0;
  printLine(
    `RUN hide=${argument("hide", "none")} warm=${
      Deno.args.includes("--warm")
    } frames=${gaps.length} ` +
      `long=${long} p95=${p95.toFixed(1)} longest=${(gaps.at(-1) ?? 0).toFixed(1)}`,
  );
}

/**
 * Runs `gesture` under the browser's tracing and prints where each long frame's time went by
 * thread: the page's main thread, the compositor, the GPU process.
 */
async function traceGesture(
  session: {
    send(method: string, parameters?: Record<string, unknown>): Promise<unknown>;
    on?(event: string, listener: (data: unknown) => void): unknown;
  },
  page: { evaluate<Result>(script: string): Promise<Result> },
  gesture: () => Promise<void>,
): Promise<void> {
  const raw: unknown[] = [];
  let finished: () => void = () => {};
  const done = new Promise<void>((resolve) => (finished = resolve));
  session.on?.("Tracing.dataCollected", (data) => {
    const value = typeof data === "object" && data !== null
      ? Reflect.get(data, "value")
      : undefined;
    if (Array.isArray(value)) raw.push(...value);
  });
  session.on?.("Tracing.tracingComplete", () => finished());
  await session.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: {
      includedCategories: [
        "devtools.timeline",
        "disabled-by-default-devtools.timeline",
        "toplevel",
        "gpu",
        "cc",
        "v8",
        "blink",
        "blink.user_timing",
      ],
    },
  });
  const marked = await page.evaluate<number>(
    "(() => { performance.mark('zoomTailSync'); return performance.now(); })()",
  );
  await page.evaluate<boolean>(START_RECORDING);
  await gesture();
  const frames = await page.evaluate<number[]>(STOP_RECORDING);
  await session.send("Tracing.end");
  await done;
  // The trace's clock is the browser's monotonic one: a page time `t` is at `t + shift` in it.
  const shift = traceShift(raw, marked);
  traceReport(raw, frames, shift, Number(argument("long", "30")));
}

/**
 * How far the trace's clock is ahead of the page's `performance.now()`, in milliseconds, read from
 * the mark the page made when tracing began: the mark's time in the trace less its time in the page.
 */
function traceShift(raw: readonly unknown[], marked: number): number {
  for (const event of raw) {
    if (typeof event !== "object" || event === null) continue;
    const ts: unknown = Reflect.get(event, "ts");
    if (Reflect.get(event, "name") === "zoomTailSync" && typeof ts === "number") {
      return ts / 1_000 - marked;
    }
  }
  return 0;
}

if (import.meta.main) {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  const entry = argument("board", "stickies");
  const board = BESIDE_BOARDS.find((one) => one.entry === entry);
  if (board === undefined) throw new NotFoundError({ message: `no board ${entry}` });
  const server = serveFolder(build);
  // `--browser-arg=--some-switch` hands a switch to the browser, to read a zoom with a feature off.
  const switches = Deno.args.filter((one) => one.startsWith("--browser-arg=")).map((one) =>
    one.slice("--browser-arg=".length)
  );
  const browser = await launchBrowser(!Deno.args.includes("--headed"), switches);
  try {
    const { page, session } = await probeSession(browser, cpuSlowdownOf(Deno.args));
    const tracing = Deno.args.includes("--trace");
    await measureStyledStory(page, server.url, ids, board.story, async (gesture) => {
      // `--warm` zooms once first, unread, so the browser's raster pipelines are not cold.
      await hideParts(page);
      if (Deno.args.includes("--warm")) await gesture();
      if (Deno.args.includes("--plain")) {
        await page.evaluate<boolean>(START_RECORDING);
        await gesture();
        summary(await page.evaluate<number[]>(STOP_RECORDING), Number(argument("long", "30")));
        return;
      }
      if (tracing) {
        await traceGesture(session, page, gesture);
        return;
      }
      await session.send("Profiler.enable");
      await session.send("Profiler.setSamplingInterval", { interval: 200 });
      await session.send("Profiler.start");
      const now = await page.evaluate<number>("performance.now()");
      await page.evaluate<boolean>(START_RECORDING);
      await gesture();
      const frames = await page.evaluate<number[]>(STOP_RECORDING);
      const stopped = await session.send("Profiler.stop");
      const profile = typeof stopped === "object" && stopped !== null
        ? Reflect.get(stopped, "profile")
        : undefined;
      // The profile's clock and the page's differ by a fixed amount: both read at the start.
      const { start } = timedSamples(profile);
      report(profile, frames, start - now, Number(argument("long", "30")));
    });
  } finally {
    await browser.close();
    await server.close();
  }
  Deno.exit(0);
}
