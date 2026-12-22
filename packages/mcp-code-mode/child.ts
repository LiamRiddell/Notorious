/**
 * @module
 * @notorious/mcp-code-mode/child: the Code Mode child process's entry (ADR-0490), kept apart from
 * the package's main entry so that the app's host loads QuickJS's engine only in a process that
 * runs as a child. `runCodeModeChild` takes away every permission the process holds and serves
 * the loader's lines until it closes the pipe.
 */
export { CHILD_MODE_ARGUMENT } from "./src/childCommand.ts";
export { runCodeModeChild } from "./src/isolate/processMain.ts";
export { CHECKER_MODE_ARGUMENT } from "./src/childCommand.ts";
export { runSemanticChecker } from "./src/checker/semanticMain.ts";
