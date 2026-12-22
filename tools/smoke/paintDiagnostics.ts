/**
 * @module
 * What a diagnostic swap run records beside its reading (#2827): the page's CPU profile of every
 * open (`NOTORIOUS_SMOKE_PROFILE`) and the browser's own trace of them (`NOTORIOUS_SMOKE_TRACE`),
 * which covers the GPU process and the compositor too. Both are written to the files the
 * environment names and are read by hand; neither changes the reading, and a run that asks for
 * neither pays nothing.
 *
 * The profile is the page's thread alone. The trace is taken on the browser's own DevTools target,
 * since the page's target answers a trace request with nothing. A trace's clock is not the page's:
 * the open marks (`notorious.board.open.first.frame` and the others, which the trace keeps as user
 * timing events) line the two up to within a tenth of a millisecond.
 */
import { DevToolsSession, openWebSocket } from "./devTools.ts";
import { type PageDriver, pause } from "./pageDriver.ts";
import type { PaintProbe } from "./paintPlan.ts";

/**
 * The trace messages kept while a diagnostic run records one, as the text DevTools sent them.
 */
const TRACE: string[] = [];

/**
 * The browser's DevTools session of the trace being recorded, or null when none is.
 */
let browserSession: DevToolsSession | null = null;

/**
 * How many half seconds a trace is waited for after it is asked to end.
 */
const TRACE_WAIT_STEPS = 60;

/**
 * The trace categories a swap is read with: the GPU process, the display compositor, the page's
 * compositor, the main thread's top level tasks and the page's own marks.
 */
const TRACE_CATEGORIES: readonly string[] = [
  "gpu",
  "viz",
  "cc",
  "toplevel",
  "benchmark",
  "blink.user_timing",
  "devtools.timeline",
  "disabled-by-default-gpu.service",
  "disabled-by-default-gpu.device",
  "disabled-by-default-viz.surface_id",
  "latency",
  "ui",
];

/**
 * The file a run is asked to write a CPU profile of its opens to (the environment's
 * `NOTORIOUS_SMOKE_PROFILE`), or null for no profile.
 */
export function profileFile(): string | null {
  const file = Deno.env.get("NOTORIOUS_SMOKE_PROFILE");
  return file === undefined || file === "" ? null : file;
}

/**
 * Opens the browser's DevTools session on `port` and starts a trace on it.
 */
async function startTrace(port: number): Promise<void> {
  TRACE.length = 0;
  const response = await fetch(`http://127.0.0.1:${port}/json/version`);
  const version: unknown = await response.json();
  const address = typeof version === "object" && version !== null
    ? Reflect.get(version, "webSocketDebuggerUrl")
    : undefined;
  const session = new DevToolsSession(await openWebSocket(String(address)));
  session.listenRaw((raw) => {
    if (raw.includes('"method":"Tracing.')) TRACE.push(raw);
  });
  await session.call("Tracing.start", {
    traceConfig: { recordMode: "recordContinuously", includedCategories: TRACE_CATEGORIES },
  });
  browserSession = session;
}

/**
 * Starts the page's CPU profiler, and the browser's trace when `NOTORIOUS_SMOKE_TRACE` names a file,
 * and answers the page's clock once they run, which the profile's own clock is later set against.
 */
export async function startProfile(page: PageDriver, port: number): Promise<number> {
  if (Deno.env.get("NOTORIOUS_SMOKE_TRACE") !== undefined) await startTrace(port);
  await page.protocol("Profiler.enable");
  await page.protocol("Profiler.setSamplingInterval", { interval: 200 });
  await page.protocol("Profiler.start");
  const now = await page.evaluate("performance.now()");
  return typeof now === "number" ? now : 0;
}

/**
 * Stops the profiler and writes its profile to `file` with the page's clock at the start and the
 * marks of every open, so the swap's window of any one can be cut from it; then ends the trace
 * and writes it where `NOTORIOUS_SMOKE_TRACE` says.
 */
export async function saveProfile(
  page: PageDriver,
  file: string,
  clock: number,
  probes: readonly PaintProbe[],
): Promise<void> {
  const stopped = await page.protocol("Profiler.stop");
  await Deno.writeTextFile(file, JSON.stringify({ stopped, clock, probes }));
  const trace = Deno.env.get("NOTORIOUS_SMOKE_TRACE");
  if (trace === undefined || browserSession === null) return;
  await browserSession.call("Tracing.end");
  // The trace is complete when the browser says so; it can take a few seconds to send.
  for (let wait = 0; wait < TRACE_WAIT_STEPS; wait++) {
    if (TRACE.some((raw) => raw.includes("tracingComplete"))) break;
    await pause(500);
  }
  await Deno.writeTextFile(trace, `[${TRACE.join(",")}]`);
  browserSession.close();
  browserSession = null;
}
