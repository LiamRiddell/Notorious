/**
 * @module
 * Where the time of a keystroke goes (#2835): with `--typing --profile` the performance probe
 * samples the page's JavaScript with the developer tools profiler while the keys of one zoom are
 * typed, and reads the browser's own counters (script, layout, style recalculation, task) before
 * and after. The report names the busiest functions by their own time, the packages that time
 * belongs to, and how the counters divide, each per key, so the 27 ms of a key at 400% zoom can be
 * placed. Reading it needs no new budget and changes none.
 */
import { KEYSTROKES } from "./keystrokeProbe.ts";
import type { ProtocolSession } from "./memoryProbe.ts";

/**
 * How often the profiler samples, in microseconds.
 */
const SAMPLE_MICROSECONDS = 100;

/**
 * How many functions and packages the report lists.
 */
const LISTED = 18;

/**
 * One node of the profile the developer tools return.
 */
interface ProfileNode {
  readonly id: number;
  readonly callFrame: {
    readonly functionName: string;
    readonly url: string;
    readonly lineNumber: number;
  };
}

/**
 * What the profiler answers when it stops.
 */
interface CpuProfile {
  readonly nodes: readonly ProfileNode[];
  readonly samples: readonly number[];
  readonly timeDeltas: readonly number[];
}

/**
 * The breakdown of the time of the keys typed at one zoom, per key, in milliseconds.
 */
export interface TypingProfile {
  readonly keys: number;
  readonly counters: Readonly<Record<string, number>>;
  readonly functions: readonly { readonly name: string; readonly selfMs: number }[];
  readonly packages: readonly { readonly name: string; readonly selfMs: number }[];
  /**
   * With `--trace`: where each thread of the browser spent its time, per key.
   */
  readonly trace?: readonly { readonly name: string; readonly ms: number }[];
  /**
   * Each key's time from the key to the end of its frame, in the order typed.
   */
  readonly keyTimes?: readonly number[];
  /**
   * With `--trace`: the main thread's long tasks and what ran inside them.
   */
  readonly long?: readonly LongTask[];
  /**
   * With `--trace`: the display compositor's frame gaps over 10 ms, in milliseconds.
   */
  readonly gaps?: readonly number[];
}

/**
 * Whether `value` is a profile as the protocol describes one.
 */
function isProfile(value: unknown): value is CpuProfile {
  return typeof value === "object" && value !== null &&
    Array.isArray(Reflect.get(value, "nodes")) &&
    Array.isArray(Reflect.get(value, "samples")) &&
    Array.isArray(Reflect.get(value, "timeDeltas"));
}

/**
 * The package a script address belongs to: the workspace package, the library, or the page itself.
 */
export function packageOf(url: string): string {
  if (url === "") return "(browser)";
  const library = /node_modules\/(?:\.deno\/)?((?:@[^/@]+\/)?[^/@]+)/.exec(url);
  if (library?.[1] !== undefined) return library[1];
  const workspace = /packages\/([^/]+)\//.exec(url);
  if (workspace?.[1] !== undefined) return `@notorious/${workspace[1]}`;
  return url.split("/").slice(-1)[0] ?? url;
}

/**
 * Each function's and package's own time in `profile`, in milliseconds per key, busiest first.
 */
export function selfTimes(
  profile: CpuProfile,
  keys: number,
): Pick<TypingProfile, "functions" | "packages"> {
  const byNode = new Map(profile.nodes.map((node) => [node.id, node]));
  const functions = new Map<string, number>();
  const packages = new Map<string, number>();
  profile.samples.forEach((id, index) => {
    const node = byNode.get(id);
    const microseconds = profile.timeDeltas[index] ?? 0;
    if (node === undefined || !Number.isFinite(microseconds) || microseconds < 0) return;
    // The time the page waited for the next key is no work.
    if (node.callFrame.functionName === "(idle)") return;
    const frame = node.callFrame;
    const name = `${frame.functionName || "(anonymous)"} ${
      packageOf(frame.url)
    }:${frame.lineNumber}`;
    functions.set(name, (functions.get(name) ?? 0) + microseconds);
    const owner = packageOf(frame.url);
    packages.set(owner, (packages.get(owner) ?? 0) + microseconds);
  });
  const perKey = (totals: ReadonlyMap<string, number>) =>
    [...totals].sort((one, other) => other[1] - one[1]).slice(0, LISTED).map(([name, total]) => ({
      name,
      selfMs: Math.round((total / 1000 / Math.max(1, keys)) * 100) / 100,
    }));
  return { functions: perKey(functions), packages: perKey(packages) };
}

/**
 * The counters of the page the profile is read beside, in seconds.
 */
const COUNTERS = ["ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "TaskDuration"];

/**
 * The page's counters now, by name.
 */
async function counters(session: ProtocolSession): Promise<Map<string, number>> {
  const answer = await session.send("Performance.getMetrics");
  const listed = typeof answer === "object" && answer !== null
    ? Reflect.get(answer, "metrics")
    : undefined;
  const found = new Map<string, number>();
  for (const metric of Array.isArray(listed) ? listed : []) {
    const name: unknown = Reflect.get(metric, "name");
    const value: unknown = Reflect.get(metric, "value");
    if (typeof name === "string" && typeof value === "number" && COUNTERS.includes(name)) {
      found.set(name, value);
    }
  }
  return found;
}

/**
 * Profiles one stretch of typing: `type` runs with the profiler and the counters on, and the
 * breakdown of its `keys` keys is answered.
 */
export async function profileTyping(
  session: ProtocolSession,
  keys: number,
  type: () => Promise<unknown>,
): Promise<TypingProfile | undefined> {
  await session.send("Performance.enable");
  await session.send("Profiler.enable");
  await session.send("Profiler.setSamplingInterval", { interval: SAMPLE_MICROSECONDS });
  const before = await counters(session);
  await session.send("Profiler.start");
  await type();
  const stopped = await session.send("Profiler.stop");
  const after = await counters(session);
  const profile: unknown = typeof stopped === "object" && stopped !== null
    ? Reflect.get(stopped, "profile")
    : undefined;
  await session.send("Profiler.disable");
  if (!isProfile(profile)) return undefined;
  const delta: Record<string, number> = {};
  for (const name of COUNTERS) {
    const change = (after.get(name) ?? 0) - (before.get(name) ?? 0);
    delta[name] = Math.round((change * 1000 / Math.max(1, keys)) * 100) / 100;
  }
  return { keys, counters: delta, ...selfTimes(profile, keys) };
}

/**
 * How many trace entries the report lists.
 */
const TRACE_LISTED = 28;

/**
 * Whether `value` is an object, for reading a trace event's fields.
 */
function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/**
 * The time each thread spent in each kind of event, in milliseconds per key, busiest first. A kind
 * nested inside another is counted in both, so the entries are read one by one, not added.
 */
export function traceTimes(
  events: readonly unknown[],
  keys: number,
): readonly { readonly name: string; readonly ms: number }[] {
  const threadNames = new Map<string, string>();
  for (const event of events) {
    if (!isObject(event) || Reflect.get(event, "name") !== "thread_name") continue;
    const args: unknown = Reflect.get(event, "args");
    const name = isObject(args) ? Reflect.get(args, "name") : undefined;
    if (typeof name === "string") {
      threadNames.set(`${Reflect.get(event, "pid")}:${Reflect.get(event, "tid")}`, name);
    }
  }
  const totals = new Map<string, number>();
  for (const event of events) {
    if (!isObject(event) || Reflect.get(event, "ph") !== "X") continue;
    const duration: unknown = Reflect.get(event, "dur");
    const name: unknown = Reflect.get(event, "name");
    if (typeof duration !== "number" || typeof name !== "string") continue;
    const thread = threadNames.get(`${Reflect.get(event, "pid")}:${Reflect.get(event, "tid")}`) ??
      "thread";
    const entry = `${thread} ${name}`;
    totals.set(entry, (totals.get(entry) ?? 0) + duration);
  }
  return [...totals].sort((one, other) => other[1] - one[1]).slice(0, TRACE_LISTED).map((
    [name, total],
  ) => ({ name, ms: Math.round((total / 1000 / Math.max(1, keys)) * 100) / 100 }));
}

/**
 * Traces one stretch of typing with the browser's timeline categories and answers where each
 * thread's time went, per key. The session must be able to listen (the real one does).
 */
export async function traceTyping(
  session: ProtocolSession,
  keys: number,
  type: () => Promise<unknown>,
): Promise<{
  readonly trace: readonly { readonly name: string; readonly ms: number }[];
  readonly long: readonly LongTask[];
  readonly gaps: readonly number[];
}> {
  const listen: unknown = Reflect.get(session, "on");
  if (typeof listen !== "function") return { trace: [], long: [], gaps: [] };
  const events: unknown[] = [];
  let finished: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    finished = resolve;
  });
  Reflect.apply(listen, session, ["Tracing.dataCollected", (payload: unknown) => {
    const value = isObject(payload) ? Reflect.get(payload, "value") : undefined;
    if (Array.isArray(value)) events.push(...value);
  }]);
  Reflect.apply(listen, session, ["Tracing.tracingComplete", () => finished()]);
  await session.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline,v8,cc,gpu,viz",
    transferMode: "ReportEvents",
  });
  await type();
  await session.send("Tracing.end");
  await done;
  return {
    trace: traceTimes(events, keys),
    long: longTasks(events),
    gaps: presentationGaps(events),
  };
}

/**
 * What a long task of the page's main thread held, for the ones at least `LONG_TASK_MS` long.
 */
export interface LongTask {
  readonly ms: number;
  readonly inside: readonly { readonly name: string; readonly ms: number }[];
  readonly calls: readonly { readonly name: string; readonly ms: number }[];
}

/**
 * The shortest main thread task the report opens up, in milliseconds.
 */
const LONG_TASK_MS = 12;

/**
 * The main thread's long tasks and what ran inside each: the kinds of event, and the functions the
 * page called, by their own names.
 */
export function longTasks(events: readonly unknown[]): readonly LongTask[] {
  // First the main thread of the page: the one thread whose name says so.
  const mains = new Set<string>();
  for (const event of events) {
    if (!isObject(event) || Reflect.get(event, "name") !== "thread_name") continue;
    const args: unknown = Reflect.get(event, "args");
    if (isObject(args) && Reflect.get(args, "name") === "CrRendererMain") {
      mains.add(`${Reflect.get(event, "pid")}:${Reflect.get(event, "tid")}`);
    }
  }
  // Then every complete event on it, with the function a call names.
  const spans: { name: string; at: number; end: number; call: string }[] = [];
  for (const event of events) {
    if (!isObject(event) || Reflect.get(event, "ph") !== "X") continue;
    if (!mains.has(`${Reflect.get(event, "pid")}:${Reflect.get(event, "tid")}`)) continue;
    const at: unknown = Reflect.get(event, "ts");
    const duration: unknown = Reflect.get(event, "dur");
    const name: unknown = Reflect.get(event, "name");
    if (typeof at !== "number" || typeof duration !== "number" || typeof name !== "string") {
      continue;
    }
    const args: unknown = Reflect.get(event, "args");
    const data: unknown = isObject(args) ? Reflect.get(args, "data") : undefined;
    const call = isObject(data)
      ? `${String(Reflect.get(data, "functionName") ?? "")} ${
        String(Reflect.get(data, "url") ?? "").split("/").slice(-1)[0]
      }:${String(Reflect.get(data, "lineNumber") ?? "")}`
      : "";
    spans.push({ name, at, end: at + duration, call });
  }
  const tasks = spans.filter((span) =>
    span.name === "RunTask" && span.end - span.at >= LONG_TASK_MS * 1000
  );
  // Then, for each long task, what ran inside it and which functions were called.
  const found: LongTask[] = [];
  for (const task of tasks) {
    const inside = new Map<string, number>();
    const calls = new Map<string, number>();
    for (const span of spans) {
      if (span === task || span.at < task.at || span.end > task.end) continue;
      inside.set(span.name, (inside.get(span.name) ?? 0) + (span.end - span.at));
      if (span.name === "FunctionCall" && span.call !== "") {
        calls.set(span.call, (calls.get(span.call) ?? 0) + (span.end - span.at));
      }
    }
    const top = (totals: ReadonlyMap<string, number>) =>
      [...totals].sort((one, other) => other[1] - one[1]).slice(0, 6).map(([name, total]) => ({
        name,
        ms: Math.round(total / 10) / 100,
      }));
    found.push({
      ms: Math.round((task.end - task.at) / 10) / 100,
      inside: top(inside),
      calls: top(calls),
    });
  }
  return found.sort((one, other) => other.ms - one.ms).slice(0, 8);
}

/**
 * The developer tools session of each page the probe made, kept for `--profile`.
 */
const SESSIONS = new WeakMap<object, ProtocolSession>();

/**
 * Keeps `session` for `page`, so the typing probe can profile the page's keys, and answers it.
 */
export function rememberSession<Session extends ProtocolSession>(
  page: object,
  session: Session,
): Session {
  SESSIONS.set(page, session);
  return session;
}

/**
 * What the typing probe runs each zoom's keys through under `--profile`: the keys typed, and the
 * breakdown of their time as a profile of the page's JavaScript, or with `--trace` as the
 * browser's timeline (the two would disturb each other, so one runs at a time). None without
 * `--profile`, or for a page with no session.
 */
export function observedTyping(page: object): ObservedTyping | undefined {
  const session = SESSIONS.get(page);
  if (session === undefined || !Deno.args.includes("--profile")) return undefined;
  const trace = Deno.args.includes("--trace");
  return async (type) => {
    let times: unknown[] = [];
    const typed = async () => {
      times = await type();
    };
    // Each key's time, as typed, kept beside the breakdown.
    const keyTimes = () =>
      times.filter((time): time is number => typeof time === "number")
        .map((time) => Math.round(time * 10) / 10);
    if (trace) {
      const traced = await traceTyping(session, KEYSTROKES, typed);
      const profile = {
        keys: KEYSTROKES,
        counters: {},
        functions: [],
        packages: [],
        trace: traced.trace,
        long: traced.long,
        gaps: traced.gaps,
        keyTimes: keyTimes(),
      };
      return { times, profile };
    }
    const profile = await profileTyping(session, KEYSTROKES, typed);
    return {
      times,
      profile: profile === undefined ? undefined : { ...profile, keyTimes: keyTimes() },
    };
  };
}

/**
 * Runs a zoom's keys and answers their times with the breakdown of where they went.
 */
export type ObservedTyping = (type: () => Promise<unknown[]>) => Promise<{
  readonly times: unknown[];
  readonly profile: TypingProfile | undefined;
}>;

/**
 * The gaps between the display compositor's frames that were longer than the usual one, in
 * milliseconds, longest first: a gap that is a whole number of display intervals says the browser
 * waited for the screen (Windows presentation), not for the page.
 */
export function presentationGaps(events: readonly unknown[]): readonly number[] {
  const starts: number[] = [];
  for (const event of events) {
    if (!isObject(event) || Reflect.get(event, "name") !== "Display::DrawAndSwap") continue;
    const at: unknown = Reflect.get(event, "ts");
    if (typeof at === "number" && Number.isFinite(at)) starts.push(at);
  }
  starts.sort((one, other) => one - other);
  const gaps = starts.slice(1).map((at, index) => (at - (starts[index] ?? at)) / 1000);
  return gaps.filter((gap) => gap > 10 && gap < 60).sort((one, other) => other - one).slice(0, 24)
    .map((gap) => Math.round(gap * 10) / 10);
}
