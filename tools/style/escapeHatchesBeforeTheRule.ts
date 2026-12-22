/**
 * @module
 *
 * How many escape hatches each TypeScript file held when the `no-escape-hatches` rule arrived
 * (ADR-0044), on `develop` and on every branch open at the time, the larger of the two. The rule
 * lets a listed file hold at most that many, so work in flight still passes verify, and each
 * pull request that converts an area removes its escape hatches and lowers or deletes its
 * lines here. Never add a path or raise a number: a new file holds none. Every file is now
 * converted, so the list is empty and no file may hold one.
 */

/**
 * Paths, relative to the repository root, to the most escape hatches each may still hold.
 */
export const ESCAPE_HATCHES_BEFORE_THE_RULE: ReadonlyMap<string, number> = new Map<
  string,
  number
>();
