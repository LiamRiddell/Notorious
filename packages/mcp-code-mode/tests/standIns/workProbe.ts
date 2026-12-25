/**
 * @module
 * Spins under the checker's own watch (ADR-0723) in a process of its own until the watch says the
 * check is over, for `semanticChecker.test.ts`. The first argument is the limit in milliseconds.
 *
 * It prints the line the watch wrote for the loader, and then one line of JSON: how long the
 * spinning thread itself had the processor and how long passed on the clock.
 */
import { processorTimeMs } from "../../src/checker/checkWork.ts";
import { WATCH_PROGRAM, type WatchedCheck } from "../../src/checker/workWatch.ts";

/**
 * How long this thread alone has had the processor, in milliseconds.
 */
function ownThreadMs(): number {
  // Deno has it and the Node types this repository checks with do not yet.
  const process: object = Reflect.get(globalThis, "process");
  const use: { readonly user: number; readonly system: number } = Reflect
    .get(process, "threadCpuUsage")();
  return (use.user + use.system) / 1_000;
}

const program = URL.createObjectURL(new Blob([WATCH_PROGRAM], { type: "text/javascript" }));
const thread = new Worker(program, { type: "module" });
await new Promise((resolve) => {
  thread.onmessage = resolve;
});
const ended = new Int32Array(new SharedArrayBuffer(4));
const limitMs = Number(Deno.args[0]);
const check: WatchedCheck = { id: 4, limitMs, usedBefore: processorTimeMs(), ended };
const threadBefore = ownThreadMs();
const started = performance.now();
thread.postMessage(check);
while (Atomics.load(ended, 0) === 0);
const report = {
  ownThreadMs: ownThreadMs() - threadBefore,
  passedMs: performance.now() - started,
};
// The watch writes its line before it does anything else; give the pipe that line first.
await new Promise((resolve) => setTimeout(resolve, 200));
Deno.stdout.writeSync(new TextEncoder().encode(`${JSON.stringify(report)}\n`));
Deno.exit(0);
