/**
 * @module
 * The Code Mode child process (ADR-0490): what runs when the loader starts a child. It takes away
 * every permission the process holds, reads the loader's messages from standard input, a JSON
 * text a line, and gives the isolate host its lines; what the host sends goes to standard output
 * the same way. Nothing else is written there, and standard error is not read. When the loader
 * closes the pipe, which it does when it ends the run or the app closes, the process ends.
 *
 * The same code runs in two kinds of process: a plain `deno run` of `processEntry.ts` started with
 * no permission flags (development, tests and any build that has a Deno beside it), and the
 * packaged app started again with `CHILD_MODE_ARGUMENT`, which holds the app's own permissions
 * until the first line here takes them away. The loader checks the states the host reports before
 * it gives the child a script, so a child that kept a permission is never used.
 */
import { logFailure } from "@notorious/validation/errorReports";
import { compiledQuickjs } from "../quickjsModule.ts";
import { lineOf, LineReader } from "../processLines.ts";
import { MAX_ANSWER_CHARACTERS } from "../runTypes.ts";
import { cutText } from "./cutText.ts";
import { IsolateHost } from "./host.ts";
import { revokeAllPermissions } from "./permissions.ts";

/**
 * The longest line the child reads, in bytes: a binding's answer at its largest, four bytes a
 * character, and an envelope.
 */
export const MAX_HOST_LINE_BYTES = 4 * (MAX_ANSWER_CHARACTERS + 4_096);

/**
 * Runs the child until the loader closes its input. Resolves when the input ends; a failure
 * the child cannot go on from ends the process with a non-zero code, which the loader reads as
 * the isolate stopping.
 */
export async function runCodeModeChild(): Promise<void> {
  // Before anything reads a message: nothing the process was started with outlives this line.
  revokeAllPermissions();
  // Private references, kept before the host deletes `Deno` from the global.
  const exit = Deno.exit.bind(Deno);
  const input = Deno.stdin.readable;
  const output = Deno.stdout.writable.getWriter();
  const host = new IsolateHost((text) => {
    // A pipe the loader closed ends the child: there is nobody to answer.
    output.write(lineOf(text)).catch((error: unknown) => {
      logFailure(error);
      exit(1);
    });
  }, compiledQuickjs);
  globalThis.addEventListener("unhandledrejection", (event) => {
    event.preventDefault();
    host.failed(
      event.reason instanceof Error ? cutText(event.reason.message, 500) : "the isolate failed",
    );
  });
  const lines = new LineReader(MAX_HOST_LINE_BYTES);
  try {
    for await (const chunk of input) {
      for (const line of lines.push(chunk)) host.heard(line);
    }
  } catch (error) {
    // A line past its limit or a pipe that failed: logged, and the process ends.
    logFailure(error);
    exit(1);
  }
  // The loader closed its input: nothing is left to serve.
  exit(0);
}
