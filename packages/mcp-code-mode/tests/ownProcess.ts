/**
 * @module
 * Runs one Code Mode script in a child process of its own (ADR-0490, #3667) and hands back how it
 * ended, for the suites that must not let one script affect another: the allowlist bypass attempts
 * (`allowlistBypassProcesses.test.ts`) and the hostile scripts (`nativeMore.test.ts`).
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { type BindingAnswer, DEFAULT_LIMITS, IsolateLoader, type RunLimits } from "../module.ts";
import { forgetRunaways } from "@notorious/protocol/workerLife";
import { codeModeRunaways } from "../src/runawayLedger.ts";
import { type BypassRun } from "./bypassChecks.ts";
import { processRuns } from "./childFixtures.ts";

/**
 * The limits of these runs: a CPU time of one second, since a cold child on a loaded machine
 * measured 300 ms for a harmless control and a script that does loop still ends at its CPU time.
 */
export const OWN_PROCESS_LIMITS: RunLimits = {
  ...DEFAULT_LIMITS,
  cpuMs: 1_000,
  wallMs: 15_000,
  calls: 100,
};

/**
 * A host that answers every binding call with success.
 */
export const ANSWERING_HOST = (): Promise<BindingAnswer> =>
  Promise.resolve({ ok: true, value: { seq: null } });

/**
 * A host that refuses every binding call, as it does an agent out of scope.
 */
export const REFUSING_HOST = (): Promise<BindingAnswer> =>
  Promise.resolve({
    ok: false,
    error: { code: "not_allowed", message: "this agent may not call that binding" },
  });

/**
 * The process id of every child that ran a script through `inItsOwnProcess`, in the order they ran.
 */
export const PROCESS_IDS: number[] = [];

/**
 * Runs one script in a child process of its own. The child's id is read while the script runs, the
 * run must not reach its wall time or leave a runaway, and the process must be gone after the
 * loader closes. `host` answers the script's binding calls.
 */
export async function inItsOwnProcess(
  source: string,
  host: () => Promise<BindingAnswer> = ANSWERING_HOST,
): Promise<BypassRun> {
  forgetRunaways();
  const loader = new IsolateLoader({ spare: false });
  let pid: number | undefined;
  try {
    const running = loader.run(source, host, { limits: OWN_PROCESS_LIMITS });
    const watching = performance.now() + 20_000;
    // The child is in the loader from the moment it is started, well over 100 ms before it can run
    // the script and until the run ends, so a poll every millisecond cannot miss it unless this
    // thread is stalled, which would stall the run it waits on as well.
    while (pid === undefined && performance.now() < watching) {
      pid = loader.childPids[0];
      if (pid === undefined) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const result = await running;
    assert(pid !== undefined, "the run never had a child process");
    assertNotEquals(pid, Deno.pid, "the script ran in the test's own process");
    PROCESS_IDS.push(pid);
    assertEquals(codeModeRunaways(), 0, "a worker was left running");
    assert(result.error?.code !== "codemode.wall-time", JSON.stringify(result.error));
    return { value: result.returned, error: result.error };
  } finally {
    await loader.close();
    if (pid !== undefined) {
      const ended = performance.now() + 10_000;
      while (await processRuns(pid) && performance.now() < ended) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert(!await processRuns(pid), `the child process ${pid} outlived its loader`);
    }
  }
}
