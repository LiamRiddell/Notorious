/**
 * @module
 * What a branch changed in the baselines and in the log of retakes, read from git (ADR-0560). Every
 * git call runs at the repository root and a failure is a typed error, never an empty answer: a
 * check that cannot see the base must not pass. Renames are not followed, so the old name of a
 * moved picture is listed as deleted and the new one as added.
 */
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { readRetakes, type Retake } from "./baselineRetakes.ts";
import { type KnownDifferences, readKnownDifferences } from "./knownDifferences.ts";

/**
 * The place of the log, relative to the repository root.
 */
export const RETAKES_PATH = "storybook/retakes.json";

/**
 * The branches whose history the baselines are compared with, in order: the private repository
 * works on `develop`, and the public repository has only `main`.
 */
export const BASE_BRANCHES: readonly string[] = ["origin/develop", "origin/main"];

/**
 * Runs git at `root` and answers its output; a failure throws with git's own words shortened.
 */
async function git(root: URL, args: readonly string[]): Promise<string> {
  const output = await new Deno.Command("git", {
    args: [...args],
    cwd: root,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!output.success) {
    const said = new TextDecoder().decode(output.stderr).trim().slice(0, 200);
    throw new InvalidOperationError({
      message: `git ${args[0]} failed while reading the baselines: ${said}`,
    });
  }
  return new TextDecoder().decode(output.stdout);
}

/**
 * The commit the branch left the base branch at, from the first of `BASE_BRANCHES` git knows. A
 * missing base is refused by name: with nothing to compare against, no baseline could be shown
 * to be unchanged.
 */
export async function baseCommit(root: URL): Promise<string> {
  for (const branch of BASE_BRANCHES) {
    try {
      await git(root, ["rev-parse", "--verify", "--quiet", branch]);
    } catch (error) {
      if (!(error instanceof InvalidOperationError)) throw error;
      continue;
    }
    return (await git(root, ["merge-base", "HEAD", branch])).trim();
  }
  throw new NotFoundError({
    message: `none of ${BASE_BRANCHES.join(", ")} is known here: run \`git fetch origin\``,
  });
}

/**
 * The file names of every baseline added, changed or deleted since `base`, in the working tree,
 * including pictures not yet added to git.
 */
export async function changedBaselineNames(root: URL, base: string): Promise<string[]> {
  const changed = await git(root, [
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    base,
    "--",
    "storybook/baselines",
  ]);
  const added = await git(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    "storybook/baselines",
  ]);
  return `${changed}\0${added}`.split("\0").filter((path) => path !== "").map((path) =>
    path.slice(path.lastIndexOf("/") + 1)
  );
}

/**
 * The log as the base commit held it; a base from before the log existed holds none.
 */
export async function baseRetakes(root: URL, base: string): Promise<Retake[]> {
  const listed = await git(root, ["ls-tree", base, "--", RETAKES_PATH]);
  if (listed.trim() === "") return [];
  return readRetakes(await git(root, ["show", `${base}:${RETAKES_PATH}`]));
}

/**
 * The place of the list of known picture differences, relative to the repository root.
 */
export const KNOWN_DIFFERENCES_PATH = "storybook/knownDifferences.json";

/**
 * The list of known differences as the base commit held it, or undefined for a base from before
 * the list existed.
 */
export async function baseKnownDifferences(
  root: URL,
  base: string,
): Promise<KnownDifferences | undefined> {
  const listed = await git(root, ["ls-tree", base, "--", KNOWN_DIFFERENCES_PATH]);
  if (listed.trim() === "") return undefined;
  return readKnownDifferences(await git(root, ["show", `${base}:${KNOWN_DIFFERENCES_PATH}`]));
}
