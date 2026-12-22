/**
 * @module
 * What the tests of the Code Mode child process share: the commands that start a stand-in child
 * with a fault, and a check that a process id is gone.
 */
import { type ChildCommand, childCommand } from "../module.ts";

const STAND_IN = new URL("./standIns/faultyIsolate.ts", import.meta.url);

/**
 * The command that starts the stand-in child with the fault `fault`: a real `deno run` with no
 * permission flag, so it holds what the real child holds, and the same heap cap.
 */
export function faulty(fault: string): ChildCommand {
  return childCommand(Deno.execPath(), STAND_IN, undefined, [fault]);
}

/**
 * Whether a process with `pid` is still running, asked of the operating system.
 */
export async function processRuns(pid: number): Promise<boolean> {
  if (Deno.build.os === "windows") {
    const output = await new Deno.Command("tasklist", {
      args: ["/FI", `PID eq ${pid}`, "/NH", "/FO", "CSV"],
      stdout: "piped",
    }).output();
    return new TextDecoder().decode(output.stdout).includes(`"${pid}"`);
  }
  const output = await new Deno.Command("kill", { args: ["-0", String(pid)], stderr: "null" })
    .output();
  return output.success;
}

/**
 * Waits until `ready` holds, checking every 20 ms for at most `ms`.
 */
export async function until(ready: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const deadline = performance.now() + ms;
  while (!(await ready())) {
    if (performance.now() > deadline) throw new Error("the condition did not hold in time");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * The gaps between the ticks of a 1 ms timer on this thread while `work` runs: their median, and
 * the longest, which a failure message names. A thread that a child process cannot stall ticks
 * about every millisecond; the median is checked, since a busy machine stalls any thread now and
 * then.
 */
export async function timerGaps(
  work: () => Promise<unknown>,
): Promise<{ readonly median: number; readonly longest: number }> {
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
 * The packaged app's executable, when the tests are asked to run against it
 * (`NOTORIOUS_PACKAGED_APP=<path to notorious.exe>`): its Code Mode child is the app started again
 * with `--notorious-code-mode-child` (ADR-0490), and the release smoke runs the permission and
 * closure tests against it once. Undefined for an ordinary run, which uses the Deno running it.
 */
export function packagedApp(): string | undefined {
  const path = Deno.env.get("NOTORIOUS_PACKAGED_APP");
  return path === undefined || path === "" ? undefined : path;
}

/**
 * The command that starts the child the tests use: the packaged app's when asked for, otherwise
 * the package's own (undefined, which the loader takes as its default).
 */
export function childUnderTest(): ChildCommand | undefined {
  const app = packagedApp();
  return app === undefined ? undefined : childCommand(app);
}
