/**
 * @module
 * Which scenarios a change can reach (#4159), for `deno task scenarios --affected`. The rule is
 * by path and errs toward running: a changed feature file reaches its own scenarios, a change to
 * anything a scenario runs on reaches them all, and so does any doubt (ADR-0632). Only a change
 * to nothing a scenario can run, such as the docs, reaches none.
 */
import { IOError } from "@notorious/validation/errors";

/**
 * What a change reaches: every scenario, with why, or the feature files named.
 */
export type Reach =
  | { readonly all: true; readonly reason: string }
  | { readonly all: false; readonly features: readonly string[] };

/**
 * Where feature files are.
 */
const SCENARIOS = "e2e/scenarios/";

/**
 * The folders and files whose change can alter what any scenario does: the app's code, the
 * runner and its steps, the tools the window run borrows, and what pins every dependency.
 */
const REACHES_ALL: readonly string[] = [
  "packages/",
  "apps/",
  "e2e/",
  "tools/",
  "storybook/",
  "deno.json",
  "deno.lock",
];

/**
 * What the changed `paths`, each from the repository's root with forward slashes, reach.
 */
export function reachOf(paths: readonly string[]): Reach {
  const features = new Set<string>();
  for (const path of paths) {
    if (path.startsWith(SCENARIOS) && path.endsWith(".feature")) {
      features.add(path);
      continue;
    }
    const all = REACHES_ALL.find((start) => path === start || path.startsWith(start));
    if (all !== undefined && (all.endsWith("/") || path === all)) {
      return { all: true, reason: `${path.slice(0, 160)} changed` };
    }
  }
  return { all: false, features: [...features].sort() };
}

/**
 * Runs git in `root` and answers what it printed. Throws `IOError` when it fails.
 */
async function git(root: string, args: readonly string[]): Promise<string> {
  const { success, stdout, stderr } = await new Deno.Command("git", {
    args: [...args],
    cwd: root,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!success) {
    const why = new TextDecoder().decode(stderr).trim().slice(0, 160);
    throw new IOError({ message: `git ${args[0] ?? ""} failed: ${why}` });
  }
  return new TextDecoder().decode(stdout);
}

/**
 * The paths that differ from `base` in the working tree of `root`, with the files not yet added
 * to git. `base` undefined is the merge base with `origin/develop`.
 */
export async function changesSince(root: string, base: string | undefined): Promise<string[]> {
  const from = base ?? (await git(root, ["merge-base", "HEAD", "origin/develop"])).trim();
  const listed = [
    await git(root, ["diff", "--name-only", "-z", "--no-renames", from, "--"]),
    await git(root, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ];
  return [...new Set(listed.flatMap((list) => list.split("\0")).filter((path) => path !== ""))];
}

/**
 * What the change since `base` in `root` reaches. A change that cannot be read reaches all.
 */
export async function reachSince(root: string, base: string | undefined): Promise<Reach> {
  try {
    return reachOf(await changesSince(root, base));
  } catch (error) {
    if (!(error instanceof IOError)) throw error;
    return { all: true, reason: `the change could not be read (${error.message})` };
  }
}
