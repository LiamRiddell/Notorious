/**
 * @module
 * The semantic checker's child process (ADR-0626): what runs when the loader starts a checker. It
 * takes away every permission the process holds, says it is ready and reports the states it is left
 * with (which the loader checks), and then answers one request a
 * line on standard input with one answer a line on standard output: the script's type errors
 * against the session's declarations, from TypeScript 6's language service. It runs under a V8 heap
 * cap, and a second thread tells the loader when a check has worked for longer than it may
 * (ADR-0723, `workWatch.ts`), which kills it. So a script that makes the checker grow or spin
 * (security review H3) ends this process and nothing else. When the loader closes the pipe the
 * process ends.
 *
 * TypeScript is imported statically, before the permissions are taken away, because a module
 * cannot be loaded after that. It holds no permission to read anything it was not loaded with.
 */
import "./emptyEnvironment.ts";
import { logFailure } from "@notorious/validation/errorReports";
import { UnexpectedError } from "@notorious/validation/errors";
import { lineOf, LineReader } from "../processLines.ts";
import { permissionStates, revokeAllPermissions } from "../isolate/permissions.ts";
import { MAX_CHECK_REQUEST_BYTES } from "./checkLimits.ts";
import { ScriptChecker } from "./typeCheck.ts";
import { WorkWatch } from "./workWatch.ts";

/**
 * The heap, in bytes, past which a checker answers that it should be ended and started fresh, so
 * what one check left behind is never carried into the next.
 */
export const RETIRE_HEAP_BYTES = 256 * 1024 * 1024;

/**
 * One check asked for: the script, what it is checked against and how long the check may work.
 */
interface CheckRequest {
  readonly id: number;
  readonly source: string;
  readonly declarations: string;
  readonly limitMs: number;
}

/**
 * The request in one line, or null for a line that is not a request.
 */
function readRequest(text: string): CheckRequest | null {
  let request: unknown;
  try {
    request = JSON.parse(text);
  } catch (error) {
    // A line that is not JSON is not a request; it is logged and ignored.
    logFailure(error);
    return null;
  }
  if (typeof request !== "object" || request === null) return null;
  const id: unknown = Reflect.get(request, "id");
  const source: unknown = Reflect.get(request, "source");
  const declarations: unknown = Reflect.get(request, "declarations");
  const limitMs: unknown = Reflect.get(request, "limitMs");
  if (typeof id !== "number" || typeof source !== "string" || typeof declarations !== "string") {
    return null;
  }
  return typeof limitMs === "number" ? { id, source, declarations, limitMs } : null;
}

/**
 * Answers one request line. Null when there is nothing to say: the line is not a request, or the
 * check went past its limit and the watch has told the loader so.
 */
function answerCheck(
  checker: ScriptChecker,
  watch: WorkWatch,
  text: string,
  heapUsed: number,
): string | null {
  const request = readRequest(text);
  if (request === null) return null;
  const watched = watch.begin(request.id, request.limitMs);
  const errors = checker.check(request.source, request.declarations);
  const workMs = watched.end();
  if (workMs === null) return null;
  const retire = heapUsed > RETIRE_HEAP_BYTES ? { retire: true } : {};
  return JSON.stringify({ id: request.id, errors, workMs, ...retire });
}

/**
 * Runs the checker child until the loader closes its input.
 */
export async function runSemanticChecker(): Promise<void> {
  // The permissions come away before anything is read; reading standard input needs none.
  revokeAllPermissions();
  const exit = Deno.exit.bind(Deno);
  const memoryUsage = Deno.memoryUsage.bind(Deno);
  const input = Deno.stdin.readable;
  const output = Deno.stdout.writable.getWriter();
  const send = (text: string): void => {
    output.write(lineOf(text)).catch((error: unknown) => {
      // A pipe the loader closed ends the checker: there is nobody to answer.
      logFailure(error);
      exit(1);
    });
  };
  const checker = new ScriptChecker();
  globalThis.addEventListener("unhandledrejection", (event) => {
    event.preventDefault();
    exit(1);
  });
  // A checker whose checks nobody watches is no checker: it ends, and the loader starts another.
  // It says it is ready while the watch starts, which takes a busy computer seconds.
  const starting = WorkWatch.start(() => {
    const message = "the watch over the checker's work stopped";
    logFailure(new UnexpectedError({ code: "codemode.isolate", message }));
    exit(1);
  });
  // The ready line carries the permissions the process holds; the loader refuses a grant.
  send(JSON.stringify({ type: "ready", permissions: permissionStates() }));
  const lines = new LineReader(MAX_CHECK_REQUEST_BYTES);
  try {
    for await (const chunk of input) {
      // No check begins before it is watched.
      const watch = await starting;
      for (const line of lines.push(chunk)) {
        const answer = answerCheck(checker, watch, line, memoryUsage().heapUsed);
        if (answer !== null) send(answer);
      }
    }
  } catch (error) {
    // A line past its limit or a pipe that failed: logged, and the process ends.
    logFailure(error);
    exit(1);
  }
  exit(0);
}
