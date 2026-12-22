/**
 * @module
 * The QuickJS adapter of `ScriptEngine` (ADR-0413), one of the two modules that import QuickJS.
 * QuickJS runs in a WebAssembly memory with a hard maximum, made from the module the loader
 * compiled once and handed over, so a start skips the compile. The maximum is the memory fence
 * that holds: the heap limit set under it counts nothing in this build (measured, #2916). Its
 * stack limit refuses deep recursion before V8's own stack for the WebAssembly frames
 * runs out, and an interrupt handler stops a script past its CPU time. The context starts from
 * QuickJS's plain global: no `std`, no `os`, no module loader.
 *
 * Every time the host runs QuickJS (the prelude, the script's compile and start, the jobs after an
 * answer) is a slice of the script's CPU time, so no script code runs uncounted. The script ends
 * through the prelude's own `__done` and `__fail`, never through a value the host reads back with
 * a getter or a `then` the script could have replaced. Should any code run outside a slice all
 * the same, the interrupt stops it once the run is past its CPU time from its start (H1 of the Code
 * Mode security review).
 */
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSSyncVariant,
} from "quickjs-emscripten-core";
import * as wasmfile from "@jitl/quickjs-wasmfile-release-sync";
import { UnexpectedError } from "@notorious/validation/errors";
import { SCRIPT_FILE, wrapScript } from "./prelude.ts";
import type { EngineHooks, EngineOutcome, ScriptEngine } from "./scriptEngine.ts";

/**
 * Whether a value is a synchronous QuickJS variant: what the wasmfile package exports.
 */
function isSyncVariant(value: unknown): value is QuickJSSyncVariant {
  return typeof value === "object" && value !== null && Reflect.get(value, "type") === "sync" &&
    typeof Reflect.get(value, "importFFI") === "function" &&
    typeof Reflect.get(value, "importModuleLoader") === "function";
}

/**
 * The wasmfile package's variant. Its typings describe the package as CommonJS while Deno loads its
 * ES module, so the variant is found by its shape, as the namespace's default or one level down.
 */
function wasmfileVariant(): QuickJSSyncVariant {
  const outer: unknown = Reflect.get(wasmfile, "default");
  const inner: unknown = typeof outer === "object" && outer !== null
    ? Reflect.get(outer, "default")
    : undefined;
  const found = [outer, inner].find(isSyncVariant);
  if (found === undefined) {
    throw new UnexpectedError({
      code: "codemode.isolate",
      message: "QuickJS's variant was not found",
    });
  }
  return found;
}

/**
 * What a binding call is answered when no run is under way to take it: a script that left a call
 * in flight after its run ended, in a session that goes on.
 */
const refusedAtOnce = JSON.stringify({
  ok: false,
  error: { code: "missing", message: "no run is under way" },
});

/**
 * The size of one WebAssembly memory page.
 */
const PAGE_BYTES = 64 * 1024;

/**
 * The pages a fresh memory starts with: 16 MB, grown as QuickJS asks, never past the ceiling.
 */
const INITIAL_PAGES = 256;

/**
 * The limits a QuickJS engine is made with.
 */
export interface EngineMemory {
  readonly ceilingBytes: number;
  readonly heapBytes: number;
  readonly stackBytes: number;
}

/**
 * A string property of an error, read without letting a hostile getter reach the host.
 */
function stringProperty(context: QuickJSContext, handle: QuickJSHandle, key: string): string {
  try {
    const property = context.getProp(handle, key);
    const value = context.typeof(property) === "string" ? context.getString(property) : "";
    property.dispose();
    return value;
  } catch (error) {
    // A getter that throws, or an engine out of memory, leaves the property unread.
    if (error instanceof Error) return "";
    throw error;
  }
}

/**
 * QuickJS behind `ScriptEngine`.
 */
export class QuickJsEngine implements ScriptEngine {
  readonly #runtime: QuickJSRuntime;
  readonly #context: QuickJSContext;
  readonly #pending = new Map<number, QuickJSDeferredPromise>();
  /**
   * The promises the engine refused at once, which `dispose` frees.
   */
  readonly #refused: QuickJSDeferredPromise[] = [];
  #spent = 0;
  #sliceStart: number | null = null;
  #runStart: number | null = null;
  #cpuLimit = 0;
  #interrupted = false;
  /**
   * Settles the run's outcome once; null until the script starts, and after it ended.
   */
  #settle: ((outcome: EngineOutcome) => void) | null = null;
  /**
   * The hooks of the run under way: the host functions added once call whichever run is current,
   * so a session's later runs reach their own binding calls and output.
   */
  #hooks: EngineHooks | null = null;
  /**
   * The prelude's starter, kept while the engine serves a session; null for a one-run engine and
   * until the prelude has run.
   */
  #starter: QuickJSHandle | null = null;

  private constructor(runtime: QuickJSRuntime, memory: EngineMemory) {
    this.#runtime = runtime;
    runtime.setMemoryLimit(memory.heapBytes);
    runtime.setMaxStackSize(memory.stackBytes);
    runtime.setInterruptHandler(() => {
      const now = performance.now();
      // Outside a slice no script code should run; if any does, it ends once the run is past its
      // CPU time from its start, so nothing is unbounded.
      const used = this.#sliceStart === null
        ? (this.#runStart === null ? 0 : now - this.#runStart)
        : this.#spent + (now - this.#sliceStart);
      this.#interrupted ||= used > this.#cpuLimit;
      return this.#interrupted;
    });
    this.#context = runtime.newContext();
  }

  /**
   * An engine on `module`, the loader's compiled QuickJS, in a fresh memory with a hard ceiling.
   */
  static async create(module: WebAssembly.Module, memory: EngineMemory): Promise<QuickJsEngine> {
    const wasmMemory = new WebAssembly.Memory({
      initial: INITIAL_PAGES,
      maximum: Math.ceil(memory.ceilingBytes / PAGE_BYTES),
    });
    const quickjs = await newQuickJSWASMModuleFromVariant(
      newVariant(wasmfileVariant(), { wasmModule: module, wasmMemory }),
    );
    return new QuickJsEngine(quickjs.newRuntime(), memory);
  }

  /**
   * Runs `work` as a slice of the script's CPU time.
   */
  #slice<Value>(work: () => Value): Value {
    this.#sliceStart = performance.now();
    try {
      return work();
    } finally {
      this.#spent += performance.now() - this.#sliceStart;
      this.#sliceStart = null;
    }
  }

  /**
   * Ends the run with `outcome`, once.
   */
  #end(outcome: EngineOutcome): void {
    const settle = this.#settle;
    this.#settle = null;
    settle?.(outcome);
  }

  /**
   * Adds the host functions the prelude takes into its closure: a binding call, a line of output,
   * and the script's end, with its return value's JSON text or a thrown value's name, message and
   * stack, each already text.
   */
  #addHostFunctions(): void {
    const context = this.#context;
    // A binding call answers a promise: refused at once by the engine, or answered later by id.
    const call = context.newFunction("__call", (nameHandle, inputHandle) => {
      const promise = context.newPromise();
      const id = this.#hooks?.call(context.getString(nameHandle), context.getString(inputHandle)) ??
        refusedAtOnce;
      if (typeof id === "string") {
        const refusal = context.newString(id);
        promise.resolve(refusal);
        refusal.dispose();
        // Its resolve and reject functions are freed with the engine (G3 of the re-check).
        this.#refused.push(promise);
        return promise.handle;
      }
      this.#pending.set(id, promise);
      return promise.handle;
    });
    const log = context.newFunction("__log", (textHandle) => {
      this.#hooks?.log(context.getString(textHandle));
    });
    // The script's end, each part already text the prelude made under the script's CPU limit.
    const done = context.newFunction("__done", (textHandle) => {
      this.#end({ ok: true, settled: context.getString(textHandle) });
    });
    const fail = context.newFunction("__fail", (nameHandle, messageHandle, stackHandle) => {
      this.#end({
        ok: false,
        name: context.getString(nameHandle),
        message: context.getString(messageHandle),
        stack: context.getString(stackHandle),
        interrupted: this.#interrupted,
        parse: false,
      });
    });
    // Each goes on the global for the prelude to take and delete before the script runs.
    const added: Record<string, QuickJSHandle> = {
      __call: call,
      __log: log,
      __done: done,
      __fail: fail,
    };
    for (const [name, handle] of Object.entries(added)) {
      context.setProp(context.global, name, handle);
      handle.dispose();
    }
  }

  /**
   * How a thrown value ended the script: an error QuickJS itself raised, read under a slice, so a
   * getter on it is the script's time and is interrupted with it.
   */
  #failure(handle: QuickJSHandle, parse = false): EngineOutcome {
    const context = this.#context;
    const outcome: EngineOutcome = this.#slice(() => ({
      ok: false,
      name: stringProperty(context, handle, "name") || "Error",
      message: stringProperty(context, handle, "message") ||
        (context.typeof(handle) === "string" ? context.getString(handle) : "the script failed"),
      stack: stringProperty(context, handle, "stack"),
      interrupted: this.#interrupted,
      parse,
    }));
    handle.dispose();
    return outcome;
  }

  /**
   * The outcome of a run stopped at its CPU time with no end of its own.
   */
  #interruption(): EngineOutcome {
    return {
      ok: false,
      name: "InternalError",
      message: "interrupted",
      stack: "",
      interrupted: true,
      parse: false,
    };
  }

  /**
   * Evaluates the prelude and the script, starts it through the prelude, and answers how the
   * script ends: when the prelude says so, or when the run is stopped at its CPU time. With
   * `keep` the engine holds the prelude's starter and its global for `again`: a script session.
   */
  start(
    prelude: string,
    script: string,
    hooks: EngineHooks,
    cpuMs: number,
    keep = false,
  ): Promise<EngineOutcome> {
    const outcome = this.#begin(hooks, cpuMs);
    this.#addHostFunctions();
    const context = this.#context;
    // The prelude's value is the function that starts the script.
    const preluded = this.#slice(() => context.evalCode(prelude, "prelude.js"));
    if (preluded.error !== undefined) return Promise.resolve(this.#failure(preluded.error));
    if (keep) this.#starter = preluded.value;
    return this.#launch(preluded.value, script, [], keep, outcome);
  }

  /**
   * Runs the next script of a session on the same context, so what the earlier ones left on its
   * global is still there. The prelude is not run again; the script's clock and `Math.random` take
   * the new seed and time. Answers how the script ends.
   */
  again(
    script: string,
    hooks: EngineHooks,
    cpuMs: number,
    seed: number,
    now: number,
  ): Promise<EngineOutcome> {
    const starter = this.#starter;
    if (starter === null) {
      throw new UnexpectedError({
        code: "codemode.isolate",
        message: "a session's next script was given an engine that holds no session",
      });
    }
    // A call the last script left in flight is dropped: its answer would reach no one.
    for (const promise of this.#pending.values()) promise.dispose();
    this.#pending.clear();
    const outcome = this.#begin(hooks, cpuMs);
    const context = this.#context;
    const arguments_ = [context.newNumber(seed), context.newNumber(now)];
    return this.#launch(starter, script, arguments_, true, outcome);
  }

  /**
   * Opens one run's books: its hooks, its CPU time from nothing, and the promise of how it ends.
   */
  #begin(hooks: EngineHooks, cpuMs: number): Promise<EngineOutcome> {
    this.#hooks = hooks;
    this.#cpuLimit = cpuMs;
    this.#spent = 0;
    this.#interrupted = false;
    this.#runStart = performance.now();
    return new Promise<EngineOutcome>((resolve) => {
      this.#settle = resolve;
    });
  }

  /**
   * Compiles and starts the script through `starter`. `extra` are the handles passed after the
   * script, freed here; the starter is freed too unless the engine keeps it for a session.
   */
  #launch(
    starter: QuickJSHandle,
    script: string,
    extra: readonly QuickJSHandle[],
    keep: boolean,
    outcome: Promise<EngineOutcome>,
  ): Promise<EngineOutcome> {
    const context = this.#context;
    const finish = (failure: EngineOutcome): Promise<EngineOutcome> => {
      for (const handle of extra) handle.dispose();
      if (!keep) starter.dispose();
      return Promise.resolve(failure);
    };
    // The script is compiled alone first, so one that does not parse is told apart from one that
    // throws a SyntaxError while it runs.
    const compiled = this.#slice(() =>
      context.evalCode(wrapScript(script), SCRIPT_FILE, { compileOnly: true })
    );
    if (compiled.error !== undefined) return finish(this.#failure(compiled.error, true));
    compiled.value.dispose();
    const made = this.#slice(() => context.evalCode(wrapScript(script), SCRIPT_FILE));
    if (made.error !== undefined) return finish(this.#failure(made.error));
    const started = this.#slice(() =>
      context.callFunction(starter, context.undefined, made.value, ...extra)
    );
    made.value.dispose();
    for (const handle of extra) handle.dispose();
    if (!keep) starter.dispose();
    if (started.error !== undefined) return Promise.resolve(this.#failure(started.error));
    started.value.dispose();
    this.#pump();
    return outcome;
  }

  /**
   * Runs the script's pending jobs as one slice of its CPU time. A run the interrupt stopped ends
   * here, since the prelude's end never comes for it.
   */
  #pump(): void {
    const result = this.#slice(() => this.#runtime.executePendingJobs());
    // A job that threw is the script's own error, which the prelude reports; the handle is only
    // released here.
    if (result.error !== undefined) result.error.dispose();
    if (this.#interrupted) this.#end(this.#interruption());
  }

  /**
   * Resolves the binding call `id` with `result` and runs the script on.
   */
  answer(id: number, result: string): void {
    const promise = this.#pending.get(id);
    if (promise === undefined) return;
    this.#pending.delete(id);
    // Resolving runs nothing of the script at once, but it is the script's time all the same.
    this.#slice(() => {
      const handle = this.#context.newString(result);
      promise.resolve(handle);
      handle.dispose();
    });
    promise.dispose();
    this.#pump();
  }

  /**
   * Frees the script's context and the runtime, and with them the isolate's WebAssembly memory:
   * called once the run has ended, so a host serving 64 runs never holds the memory of the 63
   * before it until a garbage collection (security review L7). Never used after.
   */
  dispose(): void {
    for (const promise of this.#pending.values()) promise.dispose();
    this.#pending.clear();
    for (const promise of this.#refused) promise.dispose();
    this.#refused.length = 0;
    this.#settle = null;
    this.#starter?.dispose();
    this.#starter = null;
    this.#hooks = null;
    this.#context.dispose();
    this.#runtime.dispose();
  }

  /**
   * CPU time spent in QuickJS so far.
   */
  cpuMs(): number {
    return this.#spent;
  }
}
