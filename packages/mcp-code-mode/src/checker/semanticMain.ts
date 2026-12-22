/**
 * @module
 * The semantic checker's child process (ADR-0626): what runs when the loader starts a checker. It
 * takes away every permission the process holds, says it is ready and reports the states it is left
 * with (which the loader checks), and then answers one request a
 * line on standard input with one answer a line on standard output: the script's type errors
 * against the session's declarations, from TypeScript 6's language service. It runs under a V8 heap
 * cap and is killed by the loader at its deadline, so a script that makes the checker grow or spin
 * (security review H3) ends this process and nothing else. When the loader closes the pipe the
 * process ends.
 *
 * TypeScript is imported statically, before the permissions are taken away, because a module
 * cannot be loaded after that. It holds no permission to read anything it was not loaded with.
 */
import "./emptyEnvironment.ts";
import { logFailure } from "@notorious/validation/errorReports";
import { lineOf, LineReader } from "../processLines.ts";
import { MAX_SCRIPT_CHARACTERS } from "../runTypes.ts";
import { permissionStates, revokeAllPermissions } from "../isolate/permissions.ts";
import { ScriptChecker } from "./typeCheck.ts";

/**
 * The longest line the checker child reads, in bytes: a script and its declarations at four bytes a
 * character, and an envelope. The declarations are the session's, built by the core.
 */
export const MAX_CHECK_REQUEST_BYTES = 4 * (MAX_SCRIPT_CHARACTERS + 1_000_000) + 4_096;

/**
 * The heap, in bytes, past which a checker answers that it should be ended and started fresh, so
 * what one check left behind is never carried into the next.
 */
export const RETIRE_HEAP_BYTES = 256 * 1024 * 1024;

/**
 * Answers one request line, or null for a line that is not a request.
 */
export function answerCheck(checker: ScriptChecker, text: string, heapUsed: number): string | null {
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
  if (typeof id !== "number" || typeof source !== "string" || typeof declarations !== "string") {
    return null;
  }
  const errors = checker.check(source, declarations);
  return JSON.stringify({ id, errors, ...(heapUsed > RETIRE_HEAP_BYTES ? { retire: true } : {}) });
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
  // The ready line carries the permissions the process holds; the loader refuses a grant.
  send(JSON.stringify({ type: "ready", permissions: permissionStates() }));
  const lines = new LineReader(MAX_CHECK_REQUEST_BYTES);
  try {
    for await (const chunk of input) {
      for (const line of lines.push(chunk)) {
        const answer = answerCheck(checker, line, memoryUsage().heapUsed);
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
