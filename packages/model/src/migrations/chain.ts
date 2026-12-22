/**
 * @module
 * Checks that a list of migration steps is a whole, honest chain (#1149, ADR-0303): it starts at
 * schema 1, has no gap and no repeat, ends at the schema this build writes, and names each
 * registered step once. `deno task migration:check` runs it on the real registry; the tests run
 * it on broken ones.
 */
import type { Migration } from "./step.ts";

/**
 * Lists what is wrong with `steps` as the chain to `current`; an empty list means nothing is.
 */
export function chainProblems(steps: readonly Migration[], current: number): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  // Step 1: each step starts where the one before ended and says it reaches the next schema.
  steps.forEach((step, at) => {
    if (step.from !== at + 1) {
      problems.push(`step ${at + 1} of the chain starts at schema ${step.from}, not ${at + 1}`);
    }
    if (step.to !== undefined && step.to !== step.from + 1) {
      problems.push(`the step from schema ${step.from} says it reaches schema ${step.to}`);
    }
    if (step.id !== undefined) {
      if (seen.has(step.id)) problems.push(`the step id ${step.id} is used twice`);
      seen.add(step.id);
    }
    if (step.kind === "step" && step.id === undefined) {
      problems.push(`the step from schema ${step.from} has no id`);
    }
  });
  // Step 2: the last step reaches the schema this build writes, no further and no short of it.
  const last = steps.at(-1);
  const reached = last === undefined ? 1 : last.from + 1;
  if (reached !== current) {
    problems.push(
      `the steps reach schema ${reached} but this build writes schema ${current}: ` +
        (reached < current ? "a step is missing" : "the number was lowered or a step is extra"),
    );
  }
  return problems;
}
