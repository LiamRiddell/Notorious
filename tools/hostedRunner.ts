/**
 * @module
 * Whether this run is on a GitHub hosted runner (ADR-0658). Hosted runners are shared and
 * slower than the reference Windows machine, so a timing check there is reported and never
 * fails; the same check still gates on a developer machine and on a self-hosted reference
 * machine (ADR-0336). The workflows say so explicitly with `NOTORIOUS_HOSTED_RUNNER=1`, so
 * `GITHUB_ACTIONS` alone never turns a gate off.
 *
 * This file reaches the validation package by a relative path, as the Storybook scripts do,
 * because they run inside Storybook's own install where the workspace's packages do not resolve.
 */
import { fallbackWhenExpected } from "../packages/validation/errors.ts";
import { is, oneOf } from "../packages/validation/module.ts";

/**
 * The environment variable the public workflows set on a hosted runner.
 */
export const HOSTED_RUNNER_VARIABLE = "NOTORIOUS_HOSTED_RUNNER";

/**
 * The one value that turns the setting on; anything else, "0" and "true" included, leaves every
 * timing check gating.
 */
const HOSTED_RUNNER_SETTING = oneOf(["1"]);

/**
 * Whether `value`, the text of the variable, says this is a hosted runner: only exactly "1".
 */
export function isHostedRunnerSetting(value: unknown): boolean {
  return is(HOSTED_RUNNER_SETTING, value);
}

/**
 * Whether this run is on a hosted runner, read from the environment. A run that may not read the
 * environment is not on a hosted runner, so a timing check keeps gating.
 */
export function isHostedRunner(): boolean {
  try {
    return isHostedRunnerSetting(Deno.env.get(HOSTED_RUNNER_VARIABLE));
  } catch (error) {
    return fallbackWhenExpected(error, false, Deno.errors.NotCapable);
  }
}
