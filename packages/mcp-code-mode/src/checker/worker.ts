/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The checker (ADR-0413): a long-lived worker with every permission denied that turns a script's
 * TypeScript into JavaScript before it runs, through `ts-blank-space`, which replaces each type
 * with spaces so every line and column stays the script's own. It is one of the modules that
 * import TypeScript, and loading TypeScript takes about 120 ms, so the loader keeps one checker
 * for every run rather than loading it in each isolate. A script given declarations is refused
 * here when it declares or computes with types (security review H3). The semantic type check is not
 * run here, since a check cannot be stopped or its heap capped in a worker (ADR-0452); it runs in a
 * child process of its own (ADR-0626, `semanticChecker.ts`).
 *
 * TypeScript reads a few environment variables as it loads, which this worker may not, so
 * `process.env` is an empty object before TypeScript is loaded.
 */
import { adoptWorkerLife, idleIfStopped, markBusy } from "@notorious/protocol/workerLife";

// Deno gives every module a Node-compatible `process`; its environment becomes an empty object,
// so nothing TypeScript reads as it loads asks for a permission this worker does not hold.
const nodeProcess: unknown = Reflect.get(globalThis, "process");
if (typeof nodeProcess === "object" && nodeProcess !== null) {
  Object.defineProperty(nodeProcess, "env", { value: {}, configurable: true, writable: false });
}

const { stripTypes } = await import("./blankSpaceStripper.ts");
const { TOO_DEEP, typeLevelRefusal } = await import("./typeLevel.ts");
const { hoistTopLevel } = await import("./sessionHoist.ts");
const { ignoreExpected } = await import("@notorious/validation/errors");

/**
 * The heap past which the checker asks, with its answer, to be ended and started fresh, so what
 * one check left behind is never carried into the next (security review H3).
 */
const RETIRE_HEAP_BYTES = 768 * 1024 * 1024;

/**
 * The answer for one script: the script as JavaScript, or why it cannot be. A script given
 * declarations that computes with types is refused from its syntax tree (ADR-0452).
 */
function prepare(source: string, declarations: unknown, session: boolean): Record<string, unknown> {
  if (typeof declarations === "string") {
    const refusal = typeLevelRefusal(source);
    if (refusal !== null) {
      return { ok: false, line: refusal.line, message: refusal.message, errors: [refusal] };
    }
  }
  try {
    const stripped = stripTypes(source);
    // A session's script has its top-level names put on the context's global (#1776).
    if (!session || !stripped.ok) return { ...stripped };
    return { ...hoistTopLevel(stripped.code) };
  } catch (error) {
    // The stripper recurses; a stack it runs out of refuses this script alone, never the checker.
    ignoreExpected(error, RangeError);
    return { ok: false, line: TOO_DEEP.line, message: TOO_DEEP.message, errors: [TOO_DEEP] };
  }
}

/**
 * The worker's own way to post.
 */
const send: (message: unknown) => void = self.postMessage.bind(self);

self.onmessage = (event: MessageEvent<unknown>) => {
  // The supervisor's first message is this checker's life (ADR-0451).
  if (adoptWorkerLife(event.data)) return;
  if (typeof event.data !== "string") return;
  markBusy();
  try {
    check(event.data);
  } finally {
    // A checker asked to stop while it ran is marked idle as soon as this returns.
    idleIfStopped();
  }
};

/**
 * Answers one request.
 */
function check(text: string): void {
  const request: unknown = JSON.parse(text);
  if (typeof request !== "object" || request === null) return;
  const id: unknown = Reflect.get(request, "id");
  const source: unknown = Reflect.get(request, "source");
  if (typeof id !== "number" || typeof source !== "string") return;
  const answer = prepare(
    source,
    Reflect.get(request, "declarations"),
    Reflect.get(request, "session") === true,
  );
  const retire = Deno.memoryUsage().heapUsed > RETIRE_HEAP_BYTES;
  send(JSON.stringify({ id, ...answer, ...(retire ? { retire: true } : {}) }));
}

send(JSON.stringify({ type: "ready" }));

// The checker's top level: anything left unhandled ends it, and the loader, its watchdog, starts
// another for the next script (ADR-0319).
self.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  self.close();
});
