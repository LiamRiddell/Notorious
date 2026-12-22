/**
 * @module
 * Code Mode's isolate measured (ADR-0413): an isolate's cold start (a fresh QuickJS instance in a
 * fresh memory, made by a loaded host, to ready and fenced), a host's own start (a new worker
 * loading the engine, paid once a host, not once a run), a run's start when the ready isolates are
 * ready, the memory one live host holds, what one binding call costs, and the 50-sticky grid end to
 * end. Run alone and at normal priority, through `deno task benchmark:code-mode`.
 */
import {
  type Bindings,
  compiledQuickjs,
  IsolateLoader,
  StartedIsolate,
} from "@notorious/mcp-code-mode";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * The value at `percent` of `values`, sorted first.
 */
function at(values: readonly number[], percent: number): number {
  return roundToTenth(percentile([...values].sort((left, right) => left - right), percent));
}

/**
 * What the isolate measures, in milliseconds and megabytes.
 */
export interface IsolateMeasurements {
  readonly coldStartMedianMs: number;
  readonly coldStartP95Ms: number;
  readonly hostStartMedianMs: number;
  readonly hostStartP95Ms: number;
  readonly readyMedianMs: number;
  readonly readyP95Ms: number;
  readonly megabytesPerIsolate: number;
  readonly callOverheadMs: number;
  readonly grid50MedianMs: number;
  readonly grid50CpuMs: number;
}

/**
 * The 50-sticky grid of the design spike: one run, 50 adds in a 10 by 5 grid.
 */
export const GRID_OF_50 = `const [board] = await notorious.boards();
const b = notorious.board(board.id);
const size = 200;
const gap = 40;
for (let index = 0; index < 50; index++) {
  const column = index % 10;
  const row = Math.floor(index / 10);
  await b.block.add({ block: { id: "grid" + index, kind: "sticky", x: column * (size + gap), y: row * (size + gap), w: size, h: size, text: "Sticky " + (index + 1) } });
}
console.log("added 50 stickies");`;

/**
 * Bindings that answer at once, so a measure is the isolate's and the loader's own cost.
 */
const ANSWERING: Bindings = (name) =>
  Promise.resolve(
    name === "board.list"
      ? { ok: true, value: [{ id: "01JD3Z8Q4M5N6P7R8S9T0V1W2X", name: "Ideas" }] }
      : { ok: true, value: { seq: null } },
  );

/**
 * A host's start, `samples` times: a new worker loading the engine and making its first isolate,
 * the QuickJS compile already done.
 */
async function hostStarts(samples: number): Promise<number[]> {
  await compiledQuickjs();
  const times: number[] = [];
  for (let index = 0; index < samples; index += 1) {
    const host = await StartedIsolate.start();
    times.push(host.startMs);
    host.stop();
  }
  return times;
}

/**
 * The cold start, `samples` times: a fresh isolate made by a loaded host, to ready and fenced, as
 * the loader asks for one after each clean run.
 */
async function coldStarts(samples: number): Promise<number[]> {
  const host = await StartedIsolate.start();
  try {
    const times: number[] = [];
    for (let index = 0; index < samples; index += 1) times.push(await host.prepare());
    return times;
  } finally {
    host.stop();
  }
}

/**
 * A run's start with its ready isolates ready: from the run's call to its script starting, the
 * type strip included.
 */
async function readyStarts(loader: IsolateLoader, samples: number): Promise<number[]> {
  // The measure is from ready isolates: a first run, not counted, and a second for the hosts the
  // loader starts with to finish starting, as they have long before an agent's first run.
  await loader.run("return 0", ANSWERING);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const times: number[] = [];
  for (let index = 0; index < samples; index += 1) {
    // The host is given time to make its next isolate, as it has between an agent's turns.
    await new Promise((resolve) => setTimeout(resolve, 300));
    times.push((await loader.run("return 1", ANSWERING)).startMs);
  }
  return times;
}

/**
 * The memory one live host holds with its ready isolate: `count` started and held, the process's
 * growth shared out.
 */
async function megabytesPerIsolate(count: number): Promise<number> {
  await compiledQuickjs();
  const before = Deno.memoryUsage().rss;
  const isolates = await Promise.all(Array.from({ length: count }, () => StartedIsolate.start()));
  const after = Deno.memoryUsage().rss;
  for (const isolate of isolates) isolate.stop();
  return (after - before) / count / 1024 / 1024;
}

/**
 * One binding call's cost: a run of 1,000 calls against a run of none, per call.
 */
async function callOverhead(loader: IsolateLoader): Promise<number> {
  const none = await loader.run("return 0", ANSWERING);
  const many = await loader.run(
    "for (let i = 0; i < 1000; i++) await notorious.board('b').block.read({}); return 0",
    ANSWERING,
    {
      limits: { calls: 1_000 },
    },
  );
  return (many.wallMs - none.wallMs) / 1_000;
}

/**
 * Every isolate measurement, `samples` of each timed one.
 */
export async function measureIsolate(samples: number): Promise<IsolateMeasurements> {
  // A host's start is paid once a host, so it is sampled apart from the isolate's cold start.
  const hosts = await hostStarts(Math.max(5, Math.floor(samples / 2)));
  const cold = await coldStarts(samples);
  // The ready start, the call cost and the grid run through one loader, as an agent's runs do.
  const loader = new IsolateLoader();
  try {
    const ready = await readyStarts(loader, samples);
    const grids = [];
    for (let index = 0; index < Math.max(3, Math.floor(samples / 4)); index += 1) {
      grids.push(await loader.run(GRID_OF_50, ANSWERING));
    }
    return {
      coldStartMedianMs: at(cold, 50),
      coldStartP95Ms: at(cold, 95),
      hostStartMedianMs: at(hosts, 50),
      hostStartP95Ms: at(hosts, 95),
      readyMedianMs: at(ready, 50),
      readyP95Ms: at(ready, 95),
      megabytesPerIsolate: roundToTenth(await megabytesPerIsolate(4)),
      callOverheadMs: Math.round((await callOverhead(loader)) * 1_000) / 1_000,
      grid50MedianMs: at(grids.map((grid) => grid.wallMs), 50),
      grid50CpuMs: at(grids.map((grid) => grid.cpuMs), 50),
    };
  } finally {
    await loader.close();
  }
}
