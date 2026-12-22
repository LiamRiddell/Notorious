/**
 * @module
 * The module a Code Mode child process starts from when a Deno runs it with no permissions
 * (ADR-0490): it runs the child until the loader closes its input.
 */
import { runCodeModeChild } from "./processMain.ts";

await runCodeModeChild();
