/**
 * @module
 * The isolate host (ADR-0413, ADR-0490): the code that runs inside a Code Mode child process. It
 * loads QuickJS's engine once and makes a fresh isolate for each script: a new QuickJS instance
 * in a new WebAssembly memory with a hard ceiling, used for one script and dropped. It reports its
 * permissions for the loader's fence check, and then deletes `Deno`, `fetch`, `WebSocket`,
 * `Worker`, `BroadcastChannel`, `EventSource`, `caches` and `navigator`, keeping private
 * references to the functions it needs. There is no outbound network: QuickJS has no fetch,
 * connect or import of any address, and the process holds no net permission either.
 *
 * Loading the engine's JavaScript is most of a cold start (about 70 ms); a fresh instance from the
 * loaded engine takes about 1 ms, so the host makes the next one before it is asked for, and says
 * `ready` once it has. Every message, both ways, is JSON text read through a schema:
 * `{ type: "setup" }` first, `{ type: "run", ... }` runs one script on the ready isolate,
 * `{ type: "prepare" }` makes the next, a binding call leaves as `{ type: "call", id, name,
 * input }`, and its answer comes back as `{ type: "answer", id, result }`. The transport is the
 * caller's: this module only takes a line to `heard` and gives one to `send`.
 */
import { logFailure } from "@notorious/validation/errorReports";
import { checkJson } from "@notorious/validation";
import { MAX_BINDING_NAME } from "./bindingName.ts";
import { NOT_JSON_MARK, preludeFor, scriptLine } from "./prelude.ts";
import { cutText } from "./cutText.ts";
import { OutputLimit } from "./outputLimit.ts";
import { type EngineMemory, QuickJsEngine } from "./quickjsEngine.ts";
import type { EngineHooks, EngineOutcome } from "./scriptEngine.ts";
import {
  HOST_MESSAGE,
  type HostMessage,
  SESSION_CEILING_BYTES,
  SESSION_HEAP_BYTES,
} from "../runTypes.ts";
import { permissionStates } from "./permissions.ts";

/**
 * The globals deleted once the engine is made: every way out the process still has.
 */
const DELETED_GLOBALS: readonly string[] = [
  "Deno",
  "fetch",
  "WebSocket",
  "WebSocketStream",
  "Worker",
  "BroadcastChannel",
  "EventSource",
  "caches",
  "navigator",
  "postMessage",
  "importScripts",
];

/**
 * What the run message carries, as the loader writes it.
 */
type RunMessage = Extract<HostMessage, { readonly type: "run" }>;

/**
 * The JSON text of a refusal the isolate answers itself.
 */
function refusalText(code: string, message: string): string {
  return JSON.stringify({ ok: false, error: { code, message } });
}

/**
 * The end of the run, as the loader reads it.
 */
function doneMessage(
  outcome: EngineOutcome,
  run: RunMessage,
  cpuMs: number,
  omitted: number,
  kept: boolean,
): string {
  // A script that threw says why, where and whether its CPU time or its parse stopped it.
  if (!outcome.ok) {
    return JSON.stringify({
      type: "done",
      ok: false,
      name: cutText(outcome.name, 200),
      message: cutText(outcome.message, 2_000),
      line: scriptLine(outcome.stack),
      interrupted: outcome.interrupted,
      parse: outcome.parse,
      cpuMs,
      omitted,
    });
  }
  // A script that ended well hands back its return value's JSON, or a note when there is none.
  const settled = outcome.settled;
  if (settled.startsWith(NOT_JSON_MARK)) {
    return JSON.stringify({
      type: "done",
      ok: true,
      returnNote: settled.slice(1),
      cpuMs,
      omitted,
      ...(kept ? { session: true } : {}),
    });
  }
  if (settled.length > run.returnCharacters) {
    const note = `the return value is ${settled.length} characters of JSON; at most ` +
      `${run.returnCharacters} come back, so log or return less`;
    return JSON.stringify({
      type: "done",
      ok: true,
      returnNote: note,
      cpuMs,
      omitted,
      ...(kept ? { session: true } : {}),
    });
  }
  return JSON.stringify({
    type: "done",
    ok: true,
    ...(settled === "" ? {} : { json: settled }),
    cpuMs,
    omitted,
    ...(kept ? { session: true } : {}),
  });
}

/**
 * The engine's inputs, kept from the setup message: the compiled QuickJS and the memory limits.
 */
interface HostSetup {
  readonly module: WebAssembly.Module;
  readonly memory: EngineMemory;
}

/**
 * One isolate host: what it makes isolates from, its permissions as reported before `Deno` was
 * deleted, the isolate ready for the next script, if one is, and the one binding answers go to.
 */
export class IsolateHost {
  readonly #send: (text: string) => void;
  readonly #compiled: () => Promise<WebAssembly.Module>;
  #setup: HostSetup | null = null;
  #permissions: Record<string, string> = {};
  #ready: QuickJsEngine | null = null;
  #answering: QuickJsEngine | null = null;
  /**
   * The isolate a script session keeps between runs (ADR-0413 decision 16); null for a host that
   * serves one-run isolates, and after the session ends.
   */
  #session: QuickJsEngine | null = null;
  /**
   * The id of the next binding call, counted across a session's runs so an answer to one run's
   * call can never be taken for the next run's.
   */
  #nextCallId = 0;

  /**
   * A host that gives its messages to `send` and gets the compiled QuickJS from `compiled`.
   */
  constructor(send: (text: string) => void, compiled: () => Promise<WebAssembly.Module>) {
    this.#send = send;
    this.#compiled = compiled;
  }

  /**
   * Reports a failure of the isolate itself and stops answering: the loader ends the process.
   */
  failed(message: string): void {
    // `fault` is set here alone; a script's own error reaches `done` through doneMessage, which
    // never sets it, so a script cannot pass for a failure of the isolate (security review L1).
    this.#send(JSON.stringify({ type: "done", ok: false, fault: true, message, cpuMs: 0 }));
  }

  /**
   * Takes one message line from the loader. A line that is not a message the schema reads is a
   * failure of the isolate's input, reported and not acted on.
   */
  heard(line: string): void {
    const read = checkJson(HOST_MESSAGE, line, "host");
    if (!read.ok) return this.failed("the isolate was not given a message it reads");
    const message = read.value;
    switch (message.type) {
      case "setup":
        this.#start(message).catch((error: unknown) => this.#crashed(error));
        return;
      case "answer":
        this.#answering?.answer(message.id, message.result);
        return;
      case "prepare":
        this.#prepare().catch((error: unknown) => this.#crashed(error));
        return;
      case "run":
        this.#runReady(message);
        return;
    }
  }

  #crashed(error: unknown): void {
    this.failed(error instanceof Error ? cutText(error.message, 500) : "the isolate failed");
  }

  /**
   * The setup message: the engine is loaded with the first isolate, before any global is deleted,
   * the fence reported, the globals deleted, and the host waits for its runs.
   */
  async #start(message: Extract<HostMessage, { readonly type: "setup" }>): Promise<void> {
    if (this.#setup !== null) return this.failed("the isolate was set up twice");
    const module = await this.#compiled();
    const memory: EngineMemory = {
      ceilingBytes: message.ceilingBytes,
      heapBytes: message.heapBytes,
      stackBytes: message.stackBytes,
    };
    this.#setup = { module, memory };
    const started = performance.now();
    this.#ready = await QuickJsEngine.create(module, memory);
    this.#permissions = permissionStates();
    for (const name of DELETED_GLOBALS) Reflect.deleteProperty(globalThis, name);
    this.#sendReady(started);
  }

  #sendReady(started: number): void {
    this.#send(JSON.stringify({
      type: "ready",
      permissions: this.#permissions,
      startMs: performance.now() - started,
    }));
  }

  /**
   * Makes the fresh isolate the next script runs on, and says ready with how long it took.
   */
  async #prepare(): Promise<void> {
    const setup = this.#setup;
    if (setup === null) return this.failed("the isolate was asked to prepare before its setup");
    const started = performance.now();
    this.#ready = await QuickJsEngine.create(setup.module, setup.memory);
    this.#sendReady(started);
  }

  /**
   * Runs on the ready isolate, which is taken from the host first: each isolate runs one script,
   * unless the run opens a session, which keeps its isolate, or continues the one the host keeps.
   */
  #runReady(message: RunMessage): void {
    const mode = message.session;
    if (mode !== undefined && mode !== "open" && mode !== "continue") {
      return this.failed("the isolate was given a session mode it does not know");
    }
    if (mode === "continue") {
      const kept = this.#session;
      if (kept === null) return this.failed("the isolate was given a session run with no session");
      this.#run(kept, message, "continue").catch((error: unknown) => this.#crashed(error));
      return;
    }
    const engine = this.#ready;
    this.#ready = null;
    if (engine === null) return this.failed("the isolate was given a run before it was ready");
    if (mode === "open") {
      this.#open(engine, message).catch((error: unknown) => this.#crashed(error));
      return;
    }
    this.#run(engine, message, "once").catch((error: unknown) => this.#crashed(error));
  }

  /**
   * Opens a session: the ready isolate is freed and the session's own is made with its smaller
   * heap, since the session is kept and what its variables hold stays.
   */
  async #open(ready: QuickJsEngine, message: RunMessage): Promise<void> {
    const setup = this.#setup;
    if (setup === null || this.#session !== null) {
      return this.failed("the isolate was asked to open a session twice");
    }
    ready.dispose();
    const memory: EngineMemory = {
      ceilingBytes: SESSION_CEILING_BYTES,
      heapBytes: SESSION_HEAP_BYTES,
      stackBytes: setup.memory.stackBytes,
    };
    await this.#run(await QuickJsEngine.create(setup.module, memory), message, "open");
  }

  /**
   * What the engine calls back into for one run: a binding call, which the run's call, name and
   * input limits may refuse at once, else is sent to the loader after the output before it, and a
   * line of output.
   */
  #hooks(run: RunMessage, output: OutputLimit): EngineHooks {
    let calls = 0;
    return {
      call: (name, input) => {
        calls += 1;
        if (calls > run.calls) {
          return refusalText(
            "rate_limited",
            `a run makes at most ${run.calls} calls; do the rest in another run`,
          );
        }
        if (name.length > MAX_BINDING_NAME) {
          return refusalText(
            "missing",
            `no command has a name over ${MAX_BINDING_NAME} characters`,
          );
        }
        if (input.length > run.inputCharacters) {
          return refusalText(
            "invalid",
            `a call's input is at most ${run.inputCharacters} characters of JSON`,
          );
        }
        const id = this.#nextCallId++;
        // The output written before the call reaches the loader before it.
        output.flush();
        this.#send(JSON.stringify({ type: "call", id, name, input }));
        return id;
      },
      log: (text) => output.line(text),
    };
  }

  /**
   * Runs one script on `engine` and posts how it ended. A session's engine is kept when the script
   * ended well, and freed when it threw or was stopped: what its variables hold would no longer
   * match the board, which the run applied nothing to.
   */
  async #run(engine: QuickJsEngine, run: RunMessage, mode: "once" | "open" | "continue") {
    // Output goes out in batches, and nothing past the limit is posted at all (H2).
    const output = new OutputLimit(
      run.outputCharacters,
      (lines, omitted) => this.#send(JSON.stringify({ type: "output", lines, omitted })),
    );
    // Answers go to this script's isolate until the next script starts.
    this.#answering = engine;
    const hooks = this.#hooks(run, output);
    const outcome = mode === "continue"
      ? await engine.again(run.code, hooks, run.cpuMs, run.seed, run.now)
      : await engine.start(
        preludeFor(run.seed, run.now),
        run.code,
        hooks,
        run.cpuMs,
        mode === "open",
      );
    output.flush();
    const kept = mode !== "once" && outcome.ok;
    this.#send(doneMessage(outcome, run, engine.cpuMs(), output.omitted, kept));
    // The run is over: answers go to no isolate.
    this.#answering = null;
    if (kept) {
      this.#session = engine;
      return;
    }
    // A one-run isolate's memory is freed at once, and so is a session's that did not end well.
    if (mode !== "once") this.#session = null;
    try {
      engine.dispose();
    } catch (error) {
      // The run's real answer is already sent, so a runtime that will not be freed is logged and
      // posts no second answer that the loader could read as the next run's (G3 of the re-check).
      logFailure(error);
    }
  }
}
