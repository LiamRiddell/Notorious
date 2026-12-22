/**
 * @module
 * `deno task feedback`: the coding agent's side of the dev feedback tool (ADR-0562,
 * docs/architecture/dev-feedback.md). The owner clicks elements on the running page and writes
 * comments; this command streams them (`watch`), claims one, and marks it fixed so the page
 * reloads. It is a development tool and is never part of a build.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import { defaultStore, runCommand, USAGE } from "./devFeedback/cli.ts";
import { printError, printLine } from "./terminal.ts";

if (import.meta.main) {
  const stop = new AbortController();
  // A stopped monitor or Ctrl+C ends `watch` and `serve` cleanly; the signals Windows lacks are
  // not listened for.
  for (const name of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) {
    try {
      Deno.addSignalListener(name, () => stop.abort());
    } catch (error) {
      loggedFallback(error, undefined, "process", TypeError, Deno.errors.NotSupported);
    }
  }
  try {
    if (Deno.args.length === 0 || Deno.args[0] === "help") printLine(USAGE);
    else {
      await runCommand(Deno.args, { store: defaultStore(), print: printLine, signal: stop.signal });
    }
  } catch (error) {
    printError(error instanceof Error ? error.message : "the command failed");
    Deno.exit(1);
  }
  Deno.exit(0);
}
