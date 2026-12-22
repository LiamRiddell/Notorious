/**
 * @module
 * Tests for the memory reading in the performance probe (../scripts/memoryProbe.ts, #1123): the
 * budget is read from the budgets file the way every probe reads it, a reading over the limit is
 * a miss, a run that measured nothing or too little is a miss and never a pass, and everything
 * the protocol and the operating system answer is read without being trusted.
 */
import { assert, assertEquals } from "@std/assert";
import { VALUE_EDGES } from "#test-kit";
import { missedBudgets, readBudgetsFile } from "../../benchmarks/budgetCheck.ts";
import {
  BYTES_PER_MB,
  isPageProcess,
  listedProcesses,
  megabytes,
  MEMORY_BUDGET,
  memoryMisses,
  type MemoryReading,
  memoryReport,
  metricOf,
  pageBytes,
  parseSystemMemory,
  type ProcessMemory,
} from "../scripts/memoryProbe.ts";
import { scenariosPass } from "../scripts/performanceProbe/performanceProbe.ts";

const MB = BYTES_PER_MB;

/**
 * A process holding `mb` megabytes.
 */
function process(type: string, mb: number, pid = 100): ProcessMemory {
  return { pid, type, residentBytes: mb * MB, privateBytes: null };
}

/**
 * A reading of `blocks` blocks whose renderer and GPU hold `renderer` and `gpu` megabytes.
 */
function reading(
  renderer: number,
  gpu: number,
  blocks = 10_000,
): MemoryReading {
  return {
    blocks,
    jsHeapUsedBytes: 60 * MB,
    jsHeapTotalBytes: 64 * MB,
    userAgentBytes: null,
    processes: [
      process("browser", 900, 1),
      process("renderer", renderer, 2),
      process("GPU", gpu, 3),
    ],
  };
}

const BUDGETS = {
  budgets: [{ id: MEMORY_BUDGET, limit: 500, kind: "max", unit: "MB" }],
};

Deno.test("memory probe: the budget is the file's and the file holds it", async () => {
  const file = await readBudgetsFile();
  // The probe reads the limit the budgets file states, through the same reader as the others.
  assertEquals(missedBudgets(file, [{ id: MEMORY_BUDGET, value: 499 }]), []);
  assertEquals(
    missedBudgets(file, [{ id: MEMORY_BUDGET, value: 501 }]).length,
    1,
  );
  assertEquals(memoryMisses(file, reading(200, 100)), []);
  assertEquals(memoryMisses(file, reading(400, 101)).length, 1);
});

Deno.test("memory probe: over the limit is a miss, at it is not", () => {
  assertEquals(memoryMisses(BUDGETS, reading(300, 200)), []);
  assertEquals(memoryMisses(BUDGETS, reading(300, 200.1)), [
    "canvas.memory.10k-blocks: 500.1 MB against 500 MB",
  ]);
});

Deno.test("memory probe: a run that measured nothing is a miss, never a pass", () => {
  const unmeasured = [
    "canvas.memory.10k-blocks: the board or its processes were not measured",
  ];
  assertEquals(memoryMisses(BUDGETS, null), unmeasured);
  // Fewer blocks than the story names.
  assertEquals(memoryMisses(BUDGETS, reading(10, 10, 9_999)), unmeasured);
  // No GPU process, no renderer, or none at all.
  const noGpu = { ...reading(10, 10), processes: [process("renderer", 10)] };
  const noRenderer = { ...reading(10, 10), processes: [process("GPU", 10)] };
  assertEquals(memoryMisses(BUDGETS, noGpu), unmeasured);
  assertEquals(memoryMisses(BUDGETS, noRenderer), unmeasured);
  assertEquals(
    memoryMisses(BUDGETS, { ...reading(10, 10), processes: [] }),
    unmeasured,
  );
  // A budget the file does not hold is said so.
  assertEquals(memoryMisses({ budgets: [] }, reading(10, 10)), [
    "canvas.memory.10k-blocks has no budget",
  ]);
  assertEquals(memoryMisses(null, reading(10, 10)).length, 1);
});

Deno.test("memory probe: only the renderer and the GPU count, every renderer once", () => {
  assert(isPageProcess("renderer"));
  assert(isPageProcess("GPU"));
  assert(isPageProcess("Gpu"));
  assert(!isPageProcess("browser"));
  assert(!isPageProcess("network.mojom.NetworkService"));
  assert(!isPageProcess(""));
  const processes = [
    process("browser", 900),
    process("renderer", 3),
    process("renderer", 212),
    process("GPU", 114),
    process("utility", 40),
  ];
  assertEquals(pageBytes(processes), 329 * MB);
});

Deno.test("memory probe: megabytes round and refuse what is not bytes", () => {
  assertEquals(megabytes(MB), 1);
  assertEquals(megabytes(1.25 * MB), 1.3);
  assertEquals(megabytes(0), 0);
  for (
    const value of [
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "5",
      null,
      undefined,
      {},
    ]
  ) {
    assertEquals(megabytes(value), Number.POSITIVE_INFINITY);
  }
});

Deno.test("memory probe: the report names the verdict in the shape scenariosPass reads", () => {
  const good = memoryReport(BUDGETS, reading(300, 100));
  assertEquals(good["readingMb"], 400);
  assertEquals(good["jsHeapUsedMb"], 60);
  assert(scenariosPass(good));
  const bad = memoryReport(BUDGETS, reading(450, 100));
  assertEquals(bad["misses"], [
    "canvas.memory.10k-blocks: 550 MB against 500 MB",
  ]);
  assert(!scenariosPass(bad));
  const empty = memoryReport(BUDGETS, { ...reading(1, 1), processes: [] });
  assert(!scenariosPass(empty));
  assertEquals(JSON.parse(JSON.stringify(empty)).budgets[0].reading, null);
});

/**
 * What the protocol answers to a list of processes: the list under the field it names.
 */
function processAnswer(list: unknown): unknown {
  return JSON.parse(`{"processInfo":${JSON.stringify(list)}}`);
}

Deno.test("memory probe: the processes the protocol lists are read without being trusted", () => {
  // Each entry is judged alone: a whole number id, a short type, a bounded number of them.
  const answer = processAnswer([
    { type: "browser", id: 10, cpuTime: 1 },
    { type: "GPU", id: 11 },
    { type: "renderer", id: -3 },
    { type: "renderer", id: 1.5 },
    { type: "x".repeat(33), id: 12 },
    { type: "", id: 13 },
    { type: "utility", id: "14" },
    null,
    "text",
  ]);
  assertEquals(listedProcesses(answer), [{ pid: 10, type: "browser" }, { pid: 11, type: "GPU" }]);
  const crowd = processAnswer(
    Array.from({ length: 500 }, (_, id) => ({ type: "renderer", id: id + 1 })),
  );
  assertEquals(listedProcesses(crowd).length, 64);
  for (const value of VALUE_EDGES) assertEquals(listedProcesses(value), []);
  assertEquals(listedProcesses(processAnswer("all")), []);
});

Deno.test("memory probe: the metrics the protocol lists are read without being trusted", () => {
  const metrics = {
    metrics: [{ name: "Nodes", value: 5 }, { name: "JSHeapUsedSize", value: 123 }, {
      name: "Bad",
      value: -1,
    }],
  };
  assertEquals(metricOf(metrics, "JSHeapUsedSize"), 123);
  assert(Number.isNaN(metricOf(metrics, "Missing")));
  assert(Number.isNaN(metricOf(metrics, "Bad")));
  assert(Number.isNaN(metricOf({ metrics: [{ name: "A", value: "7" }] }, "A")));
  for (const value of VALUE_EDGES) assert(Number.isNaN(metricOf(value, "A")));
});

Deno.test("memory probe: the system's answers, from Windows and from ps", () => {
  const windows = JSON.stringify([
    { Id: 1, WorkingSet64: 1_000, PrivateMemorySize64: 500 },
    { Id: 2, WorkingSet64: 2_000 },
    { Id: "3", WorkingSet64: 3_000 },
    { Id: 4, WorkingSet64: -1 },
  ]);
  const parsed = parseSystemMemory(windows);
  assertEquals([...parsed.keys()], [1, 2]);
  assertEquals(parsed.get(1), { resident: 1_000, privateBytes: 500 });
  assertEquals(parsed.get(2), { resident: 2_000, privateBytes: null });
  // One process comes back as an object, not a list.
  assertEquals(
    parseSystemMemory('{"Id":9,"WorkingSet64":8}').get(9)?.resident,
    8,
  );
  const ps = parseSystemMemory("  10  2048\n11 4\r\nnot a line\n12 x\n");
  assertEquals(ps.get(10), { resident: 2_048 * 1_024, privateBytes: null });
  assertEquals(ps.get(11)?.resident, 4 * 1_024);
  assertEquals(ps.size, 2);
  for (
    const hostile of [
      "",
      "[",
      "{",
      "[1,2",
      "null",
      "[null]",
      "__proto__ 5",
      "9".repeat(40) + " 1",
    ]
  ) {
    assertEquals(parseSystemMemory(hostile).size, 0);
  }
});
