/**
 * @module
 * The memory of a 10,000 block board in the performance probe (#1123). The mixed board story
 * (`canvas-board--largest-mixed-board`) is opened, fitted to the screen so every block is on
 * the canvas, left to settle, and then measured three ways through Chromium's developer tools
 * protocol:
 *
 * - the page's JS heap after a forced collection (`Performance.getMetrics`), used and reserved;
 * - the processes the browser started for it (`SystemInfo.getProcessInfo`), each one's memory
 *   asked of the operating system: the resident set (`WorkingSet64`, or `rss`) and, on Windows,
 *   the private bytes;
 * - `performance.measureUserAgentSpecificMemory()` where the page may call it (it needs a
 *   cross-origin isolated page, which the local Storybook server is not, so it is reported as
 *   unavailable rather than guessed).
 *
 * The reading held to `canvas.memory.10k-blocks` is the resident memory of the renderer and GPU
 * processes together: what drawing the board costs, with the browser's own process and its
 * helpers (which a window of the app shares with every other window) reported beside it. The
 * heap is a part of the renderer's memory and is reported, never added a second time.
 * `deno task storybook:perf --memory` runs it alone.
 */
import { budgetOf } from "./frameStatistics.ts";

/**
 * The budget the reading is held to.
 */
export const MEMORY_BUDGET = "canvas.memory.10k-blocks";

/**
 * The story measured: the mixed board of 10,000 blocks.
 */
export const MEMORY_STORY = "canvas-board--largest-mixed-board";

/**
 * Bytes in a megabyte; the budget is in MB of 1,048,576 bytes, as Task Manager counts them.
 */
export const BYTES_PER_MB = 1_048_576;

/**
 * How many processes at most are asked about; Edge starts a few dozen at the most.
 */
const MAX_PROCESSES = 64;

/**
 * A session of the developer tools protocol.
 */
export interface ProtocolSession {
  send(method: string, parameters?: Record<string, unknown>): Promise<unknown>;
  /**
   * Hears a protocol event, such as `Tracing.dataCollected`.
   */
  on?(event: string, listener: (data: unknown) => void): unknown;
}

/**
 * What the page can be asked while the board is open.
 */
export interface MemoryPage {
  evaluate<Result>(script: string): Promise<Result>;
}

/**
 * One process of the browser and what the operating system says it holds.
 */
export interface ProcessMemory {
  readonly pid: number;
  readonly type: string;
  readonly residentBytes: number;
  /**
   * The private bytes where the system reports them (Windows), else null.
   */
  readonly privateBytes: number | null;
}

/**
 * What one run measured.
 */
export interface MemoryReading {
  readonly blocks: number;
  readonly jsHeapUsedBytes: number;
  readonly jsHeapTotalBytes: number;
  /**
   * `measureUserAgentSpecificMemory`'s total, or null where the page may not call it.
   */
  readonly userAgentBytes: number | null;
  readonly processes: readonly ProcessMemory[];
}

/**
 * Megabytes to one decimal place; infinite for a value that is not a number of bytes.
 */
export function megabytes(bytes: unknown): number {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.round((bytes / BYTES_PER_MB) * 10) / 10;
}

/**
 * Whether a process type is one that the page's drawing costs: the renderer that runs it and
 * the GPU process that draws it.
 */
export function isPageProcess(type: string): boolean {
  const kind = type.toLowerCase();
  return kind === "renderer" || kind === "gpu";
}

/**
 * The resident bytes of the renderer and GPU processes together; infinite when there are none
 * of either, so a run that found no process never reads as a pass.
 */
export function pageBytes(processes: readonly ProcessMemory[]): number {
  const own = processes.filter((process) => isPageProcess(process.type));
  const kinds = new Set(own.map((process) => process.type.toLowerCase()));
  if (!kinds.has("renderer") || !kinds.has("gpu")) {
    return Number.POSITIVE_INFINITY;
  }
  return own.reduce((sum, process) => sum + process.residentBytes, 0);
}

/**
 * The processes the protocol listed, from `SystemInfo.getProcessInfo`'s answer: a process id and
 * a type each, a bounded number of them, and nothing else trusted.
 */
export function listedProcesses(
  answer: unknown,
): { pid: number; type: string }[] {
  if (typeof answer !== "object" || answer === null) return [];
  const list: unknown = Reflect.get(answer, "processInfo");
  if (!Array.isArray(list)) return [];
  const found: { pid: number; type: string }[] = [];
  for (const entry of list.slice(0, MAX_PROCESSES)) {
    if (typeof entry !== "object" || entry === null) continue;
    const pid: unknown = Reflect.get(entry, "id");
    const type: unknown = Reflect.get(entry, "type");
    if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) {
      continue;
    }
    if (typeof type !== "string" || type.length === 0 || type.length > 32) {
      continue;
    }
    found.push({ pid, type });
  }
  return found;
}

/**
 * A named metric of `Performance.getMetrics`' answer, or NaN when it is not a usable number.
 */
export function metricOf(answer: unknown, name: string): number {
  if (typeof answer !== "object" || answer === null) return Number.NaN;
  const metrics: unknown = Reflect.get(answer, "metrics");
  if (!Array.isArray(metrics)) return Number.NaN;
  for (const metric of metrics) {
    if (typeof metric !== "object" || metric === null) continue;
    if (Reflect.get(metric, "name") !== name) continue;
    const value: unknown = Reflect.get(metric, "value");
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : Number.NaN;
  }
  return Number.NaN;
}

/**
 * What the operating system said about one process, by process id: the lines `pid rss` of
 * `ps -o pid=,rss=` (rss in KiB), or the JSON `Get-Process` writes on Windows. Entries that are
 * not whole numbers are left out.
 */
export function parseSystemMemory(
  text: string,
): Map<number, { resident: number; privateBytes: number | null }> {
  const found = new Map<
    number,
    { resident: number; privateBytes: number | null }
  >();
  const trimmed = text.trim();
  // Windows answers JSON (an object for one process, a list for more); the others answer lines.
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      // An answer cut short is no reading; any other failure is passed on.
      if (error instanceof SyntaxError) return found;
      throw error;
    }
    for (const entry of Array.isArray(parsed) ? parsed : [parsed]) {
      if (typeof entry !== "object" || entry === null) continue;
      const pid: unknown = Reflect.get(entry, "Id");
      const resident: unknown = Reflect.get(entry, "WorkingSet64");
      const bytes: unknown = Reflect.get(entry, "PrivateMemorySize64");
      if (typeof pid !== "number" || typeof resident !== "number") continue;
      if (
        !Number.isSafeInteger(pid) || !Number.isFinite(resident) || resident < 0
      ) continue;
      const own = typeof bytes === "number" && Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
      found.set(pid, { resident, privateBytes: own });
    }
    return found;
  }
  for (const line of trimmed.split(/\r?\n/)) {
    const match = /^\s*(\d{1,10})\s+(\d{1,15})\s*$/.exec(line);
    if (match === null) continue;
    found.set(Number(match[1]), {
      resident: Number(match[2]) * 1_024,
      privateBytes: null,
    });
  }
  return found;
}

/**
 * How long the question to the operating system may take, in milliseconds. It is answered at once
 * on a healthy machine; a PowerShell that took minutes to start held the whole probe silent on 20
 * November 2026, so a slow answer is no reading and the probe goes on.
 */
export const SYSTEM_ASK_MS = 60_000;

/**
 * Asks the operating system for the memory of each process id. An answer that does not come in
 * `SYSTEM_ASK_MS` is no reading: the map is empty, and the memory budget reads as not measured.
 */
async function systemMemory(
  pids: readonly number[],
): Promise<Map<number, { resident: number; privateBytes: number | null }>> {
  if (pids.length === 0) return new Map();
  try {
    return await askSystemMemory(pids);
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") return new Map();
    throw error;
  }
}

/**
 * The question itself, with its time.
 */
async function askSystemMemory(
  pids: readonly number[],
): Promise<Map<number, { resident: number; privateBytes: number | null }>> {
  const list = pids.join(",");
  const command = Deno.build.os === "windows"
    ? new Deno.Command("powershell", {
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-Process -Id ${list} -ErrorAction SilentlyContinue | ` +
        "Select-Object Id,WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress",
      ],
      signal: AbortSignal.timeout(SYSTEM_ASK_MS),
    })
    : new Deno.Command("ps", {
      args: ["-o", "pid=,rss=", "-p", list],
      signal: AbortSignal.timeout(SYSTEM_ASK_MS),
    });
  const output = await command.output();
  return parseSystemMemory(new TextDecoder().decode(output.stdout));
}

/**
 * The script that asks the page for its user agent specific memory, answering null where the
 * page may not (it is not cross-origin isolated) or the call fails.
 */
const USER_AGENT_MEMORY = `(async () => {
  if (typeof performance.measureUserAgentSpecificMemory !== "function") return null;
  if (globalThis.crossOriginIsolated !== true) return null;
  try {
    const result = await performance.measureUserAgentSpecificMemory();
    return typeof result.bytes === "number" ? result.bytes : null;
  } catch (error) {
    // The page may refuse to measure (a security error, a DOMException); that is no reading,
    // not a failure. Anything else fails the probe.
    if (!(error instanceof DOMException)) throw error;
    return null;
  }
})()`;

/**
 * Collects garbage twice so the heap read is the board's, not the last frames' litter.
 */
async function settle(session: ProtocolSession): Promise<void> {
  await session.send("HeapProfiler.collectGarbage");
  await session.send("HeapProfiler.collectGarbage");
}

/**
 * Measures the open board's memory. `session` is the page's protocol session and `browser` the
 * browser's; both belong to the page that has the board open and settled.
 */
export async function measureMemory(
  page: MemoryPage,
  session: ProtocolSession,
  browser: ProtocolSession,
  blocks: number,
): Promise<MemoryReading> {
  // The heap first, once garbage is collected; then the operating system's word on each process
  // the browser started; then the page's own account where it may give one.
  await settle(session);
  await session.send("Performance.enable");
  const metrics = await session.send("Performance.getMetrics");
  const listed = listedProcesses(
    await browser.send("SystemInfo.getProcessInfo"),
  );
  const system = await systemMemory(listed.map((process) => process.pid));
  const processes = listed.flatMap(({ pid, type }) => {
    const held = system.get(pid);
    return held === undefined ? [] : [{
      pid,
      type,
      residentBytes: held.resident,
      privateBytes: held.privateBytes,
    }];
  });
  const userAgent = await page.evaluate<unknown>(USER_AGENT_MEMORY);
  return {
    blocks,
    jsHeapUsedBytes: metricOf(metrics, "JSHeapUsedSize"),
    jsHeapTotalBytes: metricOf(metrics, "JSHeapTotalSize"),
    userAgentBytes: typeof userAgent === "number" && Number.isFinite(userAgent) ? userAgent : null,
    processes,
  };
}

/**
 * The verdict for the memory budget: the lines missed, none when it passed. A run that measured
 * fewer blocks than the story names, or found no renderer and GPU process, is unmeasured.
 */
export function memoryMisses(
  budgets: unknown,
  reading: MemoryReading | null,
  blocks = 10_000,
): string[] {
  const whole = reading !== null && reading.blocks >= blocks;
  const value = whole ? megabytes(pageBytes(reading.processes)) : Number.POSITIVE_INFINITY;
  const budget = budgetOf(budgets, MEMORY_BUDGET);
  if (budget === undefined) return [`${MEMORY_BUDGET} has no budget`];
  if (!Number.isFinite(value)) {
    return [`${MEMORY_BUDGET}: the board or its processes were not measured`];
  }
  const meets = budget.kind === "max" ? value <= budget.limit : value >= budget.limit;
  return meets ? [] : [
    `${MEMORY_BUDGET}: ${value} ${budget.unit} against ${budget.limit} ${budget.unit}`,
  ];
}

/**
 * The memory report: each reading in megabytes, the processes beside it, and the budget's verdict
 * in the shape the other parts of the probe report (`budgets`, each with `passes`).
 */
export function memoryReport(
  budgets: unknown,
  reading: MemoryReading,
): Record<string, unknown> {
  const misses = memoryMisses(budgets, reading);
  const value = megabytes(pageBytes(reading.processes));
  // Everything in megabytes; a figure that could not be read is infinite or null, never zero.
  return {
    story: MEMORY_STORY,
    blocks: reading.blocks,
    readingMb: value,
    jsHeapUsedMb: megabytes(reading.jsHeapUsedBytes),
    jsHeapTotalMb: megabytes(reading.jsHeapTotalBytes),
    userAgentMb: reading.userAgentBytes === null ? null : megabytes(reading.userAgentBytes),
    processes: reading.processes.map((process) => ({
      pid: process.pid,
      type: process.type,
      residentMb: megabytes(process.residentBytes),
      privateMb: process.privateBytes === null ? null : megabytes(process.privateBytes),
    })),
    misses,
    budgets: [{
      id: MEMORY_BUDGET,
      reading: Number.isFinite(value) ? value : null,
      passes: misses.length === 0,
    }],
  };
}
