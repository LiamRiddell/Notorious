/**
 * @module
 * `ScriptEngine`, the interface we own over the engine that runs a script (ADR-0413): a context
 * with a memory ceiling, an interrupt and two host functions, evaluating, pumping jobs and
 * reading how the script ended. QuickJS is its one adapter (quickjsEngine.ts); swapping it for
 * another engine touches only the isolate.
 */

/**
 * What the engine calls back into: a binding call (answered later with `answer`) and a line of
 * output.
 */
export interface EngineHooks {
  /**
   * A binding call: answers its id, or the JSON text of a refusal the engine answers at once
   * without asking the host (the run's call limit spent, an input past its size).
   */
  call(name: string, input: string): number | string;
  log(text: string): void;
}

/**
 * How a script ended: with its return value as JSON text (empty for none, or the not-JSON mark
 * and a note), or with an error's name, message and stack.
 */
export type EngineOutcome =
  | { readonly ok: true; readonly settled: string }
  | {
    readonly ok: false;
    readonly name: string;
    readonly message: string;
    readonly stack: string;
    readonly interrupted: boolean;
    /**
     * True when the script did not parse, so nothing of it ran.
     */
    readonly parse: boolean;
  };

/**
 * One script's engine.
 */
export interface ScriptEngine {
  /**
   * Evaluates the prelude and the wrapped script, running it to its first wait. Answers how it
   * ends, once it does. With `keep` the engine holds its context for `again`: a script session.
   */
  start(
    prelude: string,
    script: string,
    hooks: EngineHooks,
    cpuMs: number,
    keep?: boolean,
  ): Promise<EngineOutcome>;
  /**
   * Runs the next script of a session on the same context, so what the earlier ones left on its
   * global is still there, with its own hooks, CPU time, seed and clock. Only an engine started
   * with `keep` takes it.
   */
  again(
    script: string,
    hooks: EngineHooks,
    cpuMs: number,
    seed: number,
    now: number,
  ): Promise<EngineOutcome>;
  /**
   * Hands a binding call its answer, as JSON text, and runs the script on to its next wait.
   */
  answer(id: number, result: string): void;
  /**
   * CPU time spent in the engine so far, in milliseconds.
   */
  cpuMs(): number;
}
