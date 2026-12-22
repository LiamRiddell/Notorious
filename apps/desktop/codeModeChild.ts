/**
 * @module
 * Whether this run of the app is a Code Mode child process (ADR-0490). The loader starts the
 * packaged app again with one argument and nothing else; `window.ts` then runs the child instead
 * of the app, before it opens a window, claims the instance or starts the core.
 */
import { CHECKER_MODE_ARGUMENT, CHILD_MODE_ARGUMENT } from "@notorious/mcp-code-mode";

/**
 * Whether `args` are exactly the child argument and nothing else: any other launch, with that
 * argument among others, is the app.
 */
export function isCodeModeChild(args: readonly string[]): boolean {
  return args.length === 1 && args[0] === CHILD_MODE_ARGUMENT;
}

/**
 * Whether `args` are exactly the semantic checker's argument and nothing else (ADR-0626): the
 * loader starts the packaged app again with it to check a script's types in a process of its own.
 */
export function isCodeModeChecker(args: readonly string[]): boolean {
  return args.length === 1 && args[0] === CHECKER_MODE_ARGUMENT;
}
