/**
 * @module
 * The command line of `deno task board:check`: which page to check, where the evidence pictures go
 * and which checks to run. A value that is missing, a flag that does not exist and a check that is
 * not one of the board's are refused with an `ArgumentError` naming them, never ignored.
 */
import { resolve } from "@std/path";
import { ArgumentError } from "@notorious/validation/errors";

/**
 * The checks, in the order a full run makes them. Each is one thing a person does on a board,
 * driven on the real page.
 */
export const CHECK_NAMES = ["sticky", "export", "undo", "control-states", "dialog-footer"] as const;

/**
 * One of the checks.
 */
export type CheckName = (typeof CHECK_NAMES)[number];

/**
 * The options of a run.
 */
export interface CheckOptions {
  readonly origin: string;
  readonly out: string;
  readonly only: readonly CheckName[];
}

/**
 * Whether `name` is one of the checks.
 */
export function isCheckName(name: string): name is CheckName {
  return CHECK_NAMES.some((known) => known === name);
}

/**
 * Reads the command line: `--origin` (default http://127.0.0.1:47600), `--out` (default
 * `.board-check-out`, never committed) and `--only` (a comma separated list of checks).
 */
export function readOptions(args: readonly string[]): CheckOptions {
  let origin = "http://127.0.0.1:47600";
  let out = ".board-check-out";
  let names: readonly string[] = CHECK_NAMES;
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new ArgumentError({ message: `${flag} needs a value` });
    }
    if (flag === "--origin") origin = value;
    else if (flag === "--out") out = value;
    else if (flag === "--only") names = value.split(",").map((name) => name.trim());
    else throw new ArgumentError({ message: `unknown option ${flag}` });
  }
  const only: CheckName[] = [];
  for (const name of names) {
    if (!isCheckName(name)) throw new ArgumentError({ message: `unknown check ${name}` });
    if (!only.includes(name)) only.push(name);
  }
  return { origin, out: resolve(out), only };
}
