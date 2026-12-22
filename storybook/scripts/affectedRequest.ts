/**
 * @module
 * The `--affected` option of the story runs (ADR-0632): how it is written, read and refused. It
 * lives apart from the git and graph code so reading a command line loads none of it.
 */

/**
 * What `--affected` asks for: the stories a change can alter, read against `base` (a git
 * revision), or against the merge base with `origin/develop` when `base` is undefined.
 */
export interface AffectedRequest {
  readonly base: string | undefined;
}

/**
 * The longest revision text accepted.
 */
const MAX_REVISION_LENGTH = 100;

/**
 * Reads `--affected` or `--affected=<revision>`, or answers why it is not one. A revision may hold
 * letters, digits and `. _ / ~ ^ @ { } -` and may not start with a hyphen, so it can never be read
 * by git as an option.
 */
export function parseAffected(argument: string): AffectedRequest | string {
  if (argument === "--affected") return { base: undefined };
  if (!argument.startsWith("--affected=")) {
    return `${JSON.stringify(argument.slice(0, 40))} is not --affected`;
  }
  const revision = argument.slice("--affected=".length);
  if (revision.length === 0 || revision.length > MAX_REVISION_LENGTH) {
    return `--affected= names a revision of 1 to ${MAX_REVISION_LENGTH} characters`;
  }
  if (
    revision.startsWith("-") || !/^[A-Za-z0-9._/~^@{}-]+$/.test(revision) ||
    revision.includes("..")
  ) {
    return `--affected=${
      JSON.stringify(revision.slice(0, 40))
    } is not a git revision this option reads`;
  }
  return { base: revision };
}
