/**
 * @module
 * A script's output cannot flood the core's main thread (H2 of the Code Mode security review,
 * ADR-0413). The isolate posts its output in batches and nothing past the limit, only counting what
 * it left out, which it says once at the end; the loader ends a run that sends more messages than
 * a run may. The review's proofs of concept 7 and 8 (one flooding run, and four at once) leave the
 * main thread answering a 1 ms timer as often as four scripts that only spin do: the gap between
 * its ticks is measured at the median, since four pegged cores on a busy machine stall any thread
 * now and then, flood or not, while the flood the review found stalled it all the time.
 */
import { assert, assertEquals } from "@std/assert";
import {
  type BindingAnswer,
  DEFAULT_LIMITS,
  IsolateLoader,
  type RunLimits,
  tooManyMessages,
} from "../module.ts";
import { OUTPUT_BATCH_CHARACTERS, OutputLimit } from "../src/isolate/outputLimit.ts";
import { faulty } from "./childFixtures.ts";

/**
 * A short CPU limit, so a flooding run ends soon.
 */
const LIMITS: RunLimits = { ...DEFAULT_LIMITS, cpuMs: 400, wallMs: 8_000 };

/**
 * The most the main thread may wait between ticks of a 1 ms timer, at the median, while scripts
 * flood: a few frames, where the review measured a 324 ms median for four runs. Four scripts that
 * only spin measure about 16 ms here on a busy machine.
 */
const MEDIAN_GAP_MS = 50;

/**
 * Bindings that answer at once.
 */
const ANSWERING = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: { seq: null } });

/**
 * The gaps between the ticks of a 1 ms timer on this thread while `work` runs: their median, and
 * the longest, which the failure message names.
 */
async function timerGaps(
  work: () => Promise<unknown>,
): Promise<{ median: number; longest: number }> {
  let last = performance.now();
  const gaps: number[] = [];
  const timer = setInterval(() => {
    const now = performance.now();
    gaps.push(now - last);
    last = now;
  }, 1);
  try {
    await work();
  } finally {
    clearInterval(timer);
  }
  gaps.sort((left, right) => left - right);
  return { median: gaps[Math.floor(gaps.length / 2)] ?? 0, longest: gaps.at(-1) ?? 0 };
}

/**
 * Whether the main thread kept answering: the median gap within MEDIAN_GAP_MS.
 */
function answered(gaps: { median: number; longest: number }): void {
  const said = `median ${Math.round(gaps.median)} ms, longest ${Math.round(gaps.longest)} ms`;
  assert(gaps.median < MEDIAN_GAP_MS, `the main thread waited: ${said}`);
}

Deno.test("output flood: a million lines cost a few posts, and the rest is only counted", () => {
  const posts: { lines: readonly string[]; omitted: number }[] = [];
  const output = new OutputLimit(DEFAULT_LIMITS.outputCharacters, (lines, omitted) => {
    posts.push({ lines, omitted });
  });
  for (let index = 0; index < 1_000_000; index += 1) output.line(`line ${index}`);
  output.flush();
  const written = posts.flatMap((post) => post.lines).join("\n");
  assert(written.length <= DEFAULT_LIMITS.outputCharacters, `${written.length} characters`);
  // A batch is a few kilobytes or a few hundred lines: a few dozen posts for the whole limit.
  assert(posts.length < 100, `${posts.length} posts`);
  assert(posts.every((post) => post.lines.join("\n").length <= OUTPUT_BATCH_CHARACTERS * 2));
  assert(output.omitted > 1_000_000, String(output.omitted));
  // Empty lines past the limit post nothing at all.
  const empty: unknown[] = [];
  const quiet = new OutputLimit(0, (lines) => empty.push(lines));
  for (let index = 0; index < 100_000; index += 1) quiet.line("");
  quiet.flush();
  assertEquals(empty, []);
});

Deno.test("output flood: a batch is posted before a call, so the output keeps its order", () => {
  const posts: string[][] = [];
  const output = new OutputLimit(1_000, (lines) => posts.push([...lines]));
  output.line("before");
  output.flush();
  output.line("after");
  output.flush();
  assertEquals(posts, [["before"], ["after"]]);
});

Deno.test("output flood: poc 7, one flooding run keeps the main thread answering", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    let result: Awaited<ReturnType<IsolateLoader["run"]>> | undefined;
    const gaps = await timerGaps(async () => {
      result = await loader.run(`for (;;) console.log("");`, ANSWERING, { limits: LIMITS });
    });
    assertEquals(result?.error?.code, "codemode.cpu-time", JSON.stringify(result?.error));
    answered(gaps);
  } finally {
    await loader.close();
  }
});

Deno.test("output flood: poc 8, four flooding runs at once keep the main thread answering", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    // One line longer than the whole limit comes first, so that something is left out however few
    // lines a busy machine lets four runs write before their CPU time ends.
    const flood = `console.log("x".repeat(${
      LIMITS.outputCharacters * 2
    })); let index = 0; for (;;) console.log("line " + index++);`;
    const results: Awaited<ReturnType<IsolateLoader["run"]>>[] = [];
    const gaps = await timerGaps(async () => {
      results.push(
        ...await Promise.all(
          Array.from({ length: 4 }, () => loader.run(flood, ANSWERING, { limits: LIMITS })),
        ),
      );
    });
    for (const result of results) {
      assertEquals(result.error?.code, "codemode.cpu-time");
      assert(result.output.length <= LIMITS.outputCharacters);
      assert(result.omitted > 0, "what was left out is counted");
    }
    answered(gaps);
  } finally {
    await loader.close();
  }
});

Deno.test("output flood: an isolate that sends more messages than a run may is ended", async () => {
  const loader = new IsolateLoader({ spare: false, command: faulty("chatty") });
  try {
    const result = await loader.run("console.log(1)", ANSWERING, { limits: LIMITS });
    assertEquals(result.error?.code, "codemode.isolate", JSON.stringify(result.error));
    assert(result.output.length <= LIMITS.outputCharacters);
  } finally {
    await loader.close();
  }
});

Deno.test("output flood: a script that logs and awaits a call, 5,000 times, is no flood", async () => {
  // The isolate posts the output it holds before each call, to keep the order, so each iteration
  // sends one small output message. Before the calls paid for them, 1,001 of them ended the run.
  const loader = new IsolateLoader({ spares: 1 });
  try {
    const result = await loader.run(
      "let n = 0; for (let id = 0; id < 5000; id += 1) { console.log(id); await notorious.a.b({ id }); n += 1; } return n;",
      ANSWERING,
      {
        key: "listing",
        limits: { ...DEFAULT_LIMITS, calls: 6_000, wallMs: 120_000, cpuMs: 20_000 },
      },
    );
    assertEquals(result.error, undefined, JSON.stringify(result.error));
    assertEquals(result.returned, 5_000);
    assertEquals(result.calls, 5_000);
    // The output is what the limit allows: cut, with what it left out counted.
    assert(result.output.length <= DEFAULT_LIMITS.outputCharacters);
    assert(result.output.startsWith("0\n1\n2\n"));
  } finally {
    await loader.close();
  }
});

Deno.test("output flood: the message counts pay for output with calls, and a tight loop of messages is not paid for", () => {
  const within = (messages: number, outputs: number, calls: number) =>
    !tooManyMessages({ messages, outputs, calls }, 2_000);
  // A call after each log: calls, outputs and the end.
  assert(within(2_000 + 2_000 + 1, 2_000, 2_000));
  // Output with no call, in more batches than a run's output can take: not within.
  assertEquals(within(1_050, 1_050, 0), false);
  // A run of calls past its call limit: not within, whatever else it sent.
  assertEquals(within(2_001, 0, 2_001), false);
  // Messages of any kind past twice the calls and the allowance.
  assertEquals(within(1_101, 1_000, 0), false);
  assert(within(1_100, 1_000, 0));
});
