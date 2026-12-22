/**
 * @module
 * Starts Code Mode's loader and runs one script through its child process, then says `ok`: the
 * check that the permissions a task grants are enough to start the loader (ADR-0490, #3048). A
 * task that runs the loader (`benchmark:code-mode`, `evaluate:code-mode`) is run in a test
 * with exactly its own flags and this file in place of its script. Run with no flags it refuses
 * at the first permission it lacks, which is what the test shows for a task that grants too
 * little.
 */
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { UnexpectedError } from "@notorious/validation/errors";
import { printLine } from "./terminal.ts";

const loader = new IsolateLoader({ spare: false });
try {
  const result = await loader.run("return 6 * 7", () => Promise.resolve({ ok: true, value: null }));
  if (result.returned !== 42) {
    throw new UnexpectedError({
      message: `the loader answered ${JSON.stringify(result.error ?? result.returned)}`,
    });
  }
  printLine("ok");
} finally {
  await loader.close();
}
