/**
 * @module
 * How long a script may be worked on before it runs, for both steps that read it (ADR-0723): the
 * stripper, a thread of the core, and the type check, a process of its own. Each step's limit counts
 * the processor time it uses and not the time it waits for a busy computer, and one guard on the
 * clock ends a step that neither works nor answers.
 */

/**
 * How long a step may take on the clock, its waits included, before it is ended and the script told
 * to be sent again. One that worked for its limit of 2 s was ended for that, so one that is still
 * there got a fifteenth of a processor or less, or hangs. It is half of the minute an MCP client
 * commonly waits for an answer, so the agent hears this one.
 */
export const CHECK_GUARD_MS = 30_000;

/**
 * The processor time this process has used since it started, on all its threads, in milliseconds.
 * It needs no permission. No thread has worked for longer than this grows, so it bounds the work of
 * one that cannot say itself, and a process that waits for the processor does not add to it.
 */
export function processorTimeMs(): number {
  // Deno's `process`, which has no type under a worker's library; both times are in microseconds.
  const use: { readonly userCPUTime: number; readonly systemCPUTime: number } = Reflect
    .get(globalThis, "process").resourceUsage();
  return (use.userCPUTime + use.systemCPUTime) / 1_000;
}

/**
 * What a script is told when a step met the guard after `guardMs` without having worked for its
 * `limitMs`: it is not about the script, so it says that nothing ran and that the same script can be
 * sent again.
 */
export function tooBusyWords(guardMs: number, limitMs: number): string {
  return `the computer was busy: in ${guardMs} ms the checker got less than ${limitMs} ms of ` +
    "processor time, so the script was not checked and nothing ran; send it again";
}
