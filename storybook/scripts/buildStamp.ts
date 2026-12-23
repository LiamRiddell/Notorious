/**
 * @module
 * Proves a compare runs against the build of the tree it is run in (ADR-0560). The build writes a
 * stamp, the hash of every file the build reads, beside its output; a compare started with
 * `--check-build` (the chunk jobs, which share one build) refuses a build whose stamp is not the
 * tree's, so a chunk never compares pictures of code that has since changed. `storybook:build` asks
 * `current` first and builds only when the build in `dist/storybook/static` is not of this tree
 * (ADR-0633), and `ui:check` refuses a build that is not of this tree the same way a chunk does.
 *
 * The stamp covers the files under `BUILD_INPUTS` (a test checks them against the import closure of
 * the stories and the preview) and the environment switches in `BUILD_SWITCHES`. A build removes the
 * old stamp when it begins and writes the new one only when its steps succeed, so a build cut short
 * has no stamp and is never reused. Builds must run one at a time in a clone: a second one is refused
 * while the record of the first is younger than `BUILD_LIFETIME_MILLISECONDS`.
 *
 * ```mermaid
 * flowchart LR
 *   BUILD["storybook:build"] -->|"writes"| STAMP["build-stamp.json: hash of the sources"]
 *   CHUNK["storybook:pictures --chunk i/n"] -->|"hashes the tree again"| CHECK{"same hash?"}
 *   STAMP --> CHECK
 *   CHECK -->|"yes"| RUN["compare the chunk"]
 *   CHECK -->|"no"| REFUSE["refuse by name: build again"]
 *   BUILD2["storybook:build"] -->|"asks first"| CURRENT{"stamp is the tree's hash?"}
 *   CURRENT -->|"yes"| SKIP["nothing to build"]
 *   CURRENT -->|"no"| BUILD
 * ```
 */
import {
  fallbackWhenExpected,
  ignoreExpected,
  InvalidOperationError,
  NotFoundError,
} from "../../packages/validation/errors.ts";
import { checkJson, fieldsOf, text } from "../../packages/validation/module.ts";
import { printLine } from "../../tools/printing.ts";

/**
 * The folders and files whose content the build reads, as git pathspecs. The baselines and the
 * screenshots are not read by the build, so retaking one never makes a build stale.
 */
export const BUILD_INPUTS: readonly string[] = [
  "packages",
  "storybook",
  "deno.json",
  "deno.lock",
  // What `storybook/scripts/pageStyles.ts` reads outside the two folders above; a test lists
  // the modules it imports and fails when one is not under an input.
  "apps/desktop/ui",
  // The plugin modules and tools the preview and the stories import; a test lists the closure of
  // the stories and the preview and fails when a file of it is not under an input.
  "apps/desktop/plugins",
  "tools/testComposition",
  "tools/devLive",
  "tools/devFeedback",
  "tools/kitStyles.ts",
  "tools/kitPatches.ts",
  "tools/kitUnavailablePatches.ts",
  "tools/kitSegmentedPatches.ts",
  "tools/kitFlyoutNamePatches.ts",
  "tools/tailwindPage.ts",
  "tools/printing.ts",
  "tools/terminal.ts",
  ":(exclude)storybook/baselines",
  ":(exclude)storybook/screenshots",
  ":(exclude)storybook/node_modules",
];

/**
 * The name of the stamp, inside the build's folder.
 */
export const STAMP_FILE = "build-stamp.json";

const STAMP = fieldsOf({ hash: text({ min: 64, max: 64 }) });

/**
 * The hash of one list of files: each path and the hash of its content, in path order, so the
 * answer does not depend on the order git lists them in.
 */
export async function hashFiles(
  paths: readonly string[],
  readContent: (path: string) => Promise<Uint8Array<ArrayBuffer>>,
): Promise<string> {
  const lines: string[] = [];
  for (const path of [...paths].sort()) {
    const digest = await crypto.subtle.digest("SHA-256", await readContent(path));
    lines.push(`${path} ${hex(new Uint8Array(digest))}`);
  }
  const all = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(lines.join("\n")));
  return hex(new Uint8Array(all));
}

/**
 * Bytes as lowercase hexadecimal.
 */
function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The files git knows in the tree, tracked or not yet added but not ignored, under the build's
 * inputs. A file deleted from the working tree is left out.
 */
async function treeFiles(root: URL): Promise<string[]> {
  const output = await new Deno.Command("git", {
    args: ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...BUILD_INPUTS],
    cwd: root,
    stdout: "piped",
  }).output();
  if (!output.success) {
    throw new InvalidOperationError({ message: "git could not list the tree for the build stamp" });
  }
  const names = new TextDecoder().decode(output.stdout).split("\0").filter((name) => name !== "");
  const present: string[] = [];
  for (const name of names) {
    try {
      if ((await Deno.stat(new URL(name, root))).isFile) present.push(name);
    } catch (error) {
      ignoreExpected(error, Deno.errors.NotFound);
    }
  }
  return present;
}

/**
 * The hash of the tree under `root` as the build reads it now.
 */
export async function treeHash(root: URL): Promise<string> {
  return await hashFiles(await treeFiles(root), (path) => Deno.readFile(new URL(path, root)));
}

/**
 * The environment switches that change what a build contains though no file holds them, each with
 * the value that switches it on. `storybook/configuration/main.ts` reads exactly these, and a test
 * fails when it reads another name that is not listed here.
 */
export const BUILD_SWITCHES: readonly { readonly name: string; readonly value: string }[] = [
  // The dev feedback overlay's script is part of the preview (ADR-0562).
  { name: "NOTORIOUS_DEV_FEEDBACK", value: "on" },
  // The proof of the story run's watchdog adds a story that hangs the page.
  { name: "NOTORIOUS_STORYBOOK_FIXTURES", value: "silent-browser" },
  // A build for profiles keeps its code readable instead of minified.
  { name: "STORYBOOK_READABLE_BUILD", value: "1" },
];

/**
 * The hash a build is stamped with and checked against: the tree's hash, and for a build made with
 * a switch on, a hash of its own that names the switches (and, for the overlay, the session file it
 * reads), so such a build is never taken for a plain one or for one with other switches.
 */
export async function stampHash(
  root: URL,
  environment: (name: string) => string | undefined = (name) => Deno.env.get(name),
  readSession: () => Promise<string> = () => readOverlaySession(root),
): Promise<string> {
  const hash = await treeHash(root);
  const active = BUILD_SWITCHES.filter((each) => environment(each.name) === each.value)
    .map((each) => `${each.name}=${each.value}`);
  if (active.length === 0) return hash;
  const overlay = active.some((each) => each.startsWith(`${OVERLAY_SWITCH}=`));
  const session = overlay ? await readSession() : "";
  const marked = new TextEncoder().encode(`${active.join(" ")} ${hash} ${session}`);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", marked)));
}

/**
 * The switch of the dev feedback overlay.
 */
const OVERLAY_SWITCH = "NOTORIOUS_DEV_FEEDBACK";

/**
 * The overlay's session file (its port and token, never committed), which a build with the overlay
 * on reads; empty when there is none.
 */
async function readOverlaySession(root: URL): Promise<string> {
  try {
    return await Deno.readTextFile(new URL(".feedback/session.json", root));
  } catch (error) {
    return fallbackWhenExpected(error, "", Deno.errors.NotFound);
  }
}

/**
 * How long a record of a build that began stays a build that may still be running. A build takes
 * seconds to minutes, so a record older than this is of one that was cut short.
 */
export const BUILD_LIFETIME_MILLISECONDS = 10 * 60 * 1000;

/**
 * Records the hash of the tree as it is before the build starts, in the `pending` file, and takes
 * away the stamp of the build that is there, so a build cut short can never be taken for a finished
 * one. The stamp is written from the record, so a file edited while the build runs is not stamped
 * as built. Two builds at once are refused: the record is created only when there is none, and a
 * record younger than `BUILD_LIFETIME_MILLISECONDS` is taken to be a build still running. An older
 * one, or one removed with `unlockBuild`, is a build that was cut short and is replaced.
 */
export async function beginStamp(
  root: URL,
  pending: URL,
  build?: URL,
  now: () => number = () => Date.now(),
): Promise<void> {
  const hash = await stampHash(root);
  await Deno.mkdir(new URL("./", pending), { recursive: true });
  // The record is created only when there is none; an existing one is a build running, or cut short.
  const record = JSON.stringify({ hash }) + "\n";
  try {
    await Deno.writeTextFile(pending, record, { createNew: true });
  } catch (error) {
    ignoreExpected(error, Deno.errors.AlreadyExists);
    const modified = (await Deno.stat(pending)).mtime;
    const age = modified === null ? Infinity : now() - modified.getTime();
    if (age < BUILD_LIFETIME_MILLISECONDS) {
      throw new InvalidOperationError({
        message: "a build is running here, or one was cut short a moment ago: wait, or run " +
          "`deno task storybook:build:unlock` if none is running",
      });
    }
    await Deno.writeTextFile(pending, record);
  }
  if (build !== undefined) {
    try {
      await Deno.remove(new URL(STAMP_FILE, build));
    } catch (error) {
      ignoreExpected(error, Deno.errors.NotFound);
    }
  }
}

/**
 * Removes the record of a build that began, so the next build may begin: for a build that failed,
 * or one cut short that nothing is running for. Missing is fine.
 */
export async function unlockBuild(pending: URL): Promise<void> {
  try {
    await Deno.remove(pending);
  } catch (error) {
    ignoreExpected(error, Deno.errors.NotFound);
  }
}

/**
 * Writes the stamp beside the build in `build` from the hash `beginStamp` recorded, then removes
 * the record. Refuses, by name, a build with no record of where it began or with an unreadable one.
 */
export async function finishStamp(pending: URL, build: URL): Promise<void> {
  const hash = await readHash(pending, "no record of the tree the build began with");
  await Deno.writeTextFile(new URL(STAMP_FILE, build), JSON.stringify({ hash }) + "\n");
  await Deno.remove(pending);
}

/**
 * The hash a file holds. A missing file is a `NotFoundError` with `missing` as its words; text that
 * is not JSON of the right shape is an `InvalidOperationError`, never a raw parse error.
 */
async function readHash(file: URL, missing: string): Promise<string> {
  let content: string;
  try {
    content = await Deno.readTextFile(file);
  } catch (error) {
    ignoreExpected(error, Deno.errors.NotFound);
    throw new NotFoundError({ message: missing });
  }
  const result = checkJson(STAMP, content, STAMP_FILE);
  if (!result.ok) {
    throw new InvalidOperationError({
      message: "the build stamp is not readable: run `deno task storybook:build` again",
    });
  }
  return result.value.hash;
}

/**
 * Refuses, by name, a build that has no stamp or whose stamp is not the tree's hash.
 */
export async function requireFreshBuild(root: URL, build: URL): Promise<void> {
  const stamped = await readHash(
    new URL(STAMP_FILE, build),
    "the Storybook build has no stamp: run `deno task storybook:build` first",
  );
  if (stamped !== await stampHash(root)) {
    throw new InvalidOperationError({
      message: "the Storybook build is not of this tree: run `deno task storybook:build` again",
    });
  }
}

/**
 * The files a finished build always holds; a build missing one was cut short or emptied.
 */
export const BUILD_FILES: readonly string[] = ["index.json", "iframe.html", STAMP_FILE];

/**
 * Why the build in `build` cannot be reused for the tree under `root`, or undefined when it is of
 * this tree, whole and stamped: a build that began and has not finished (`pending` exists, so one
 * may be running or was cut short), a stamp that is missing, unreadable or another tree's, or a
 * file a finished build holds that is gone.
 */
export async function staleReason(
  root: URL,
  build: URL,
  pending?: URL,
): Promise<string | undefined> {
  if (pending !== undefined && await exists(pending)) {
    return "a build began here and has not finished";
  }
  for (const file of BUILD_FILES) {
    if (!await exists(new URL(file, build))) return `the build has no ${file}`;
  }
  return await freshBuildRefusal(root, build);
}

/**
 * Whether a file exists.
 */
async function exists(file: URL): Promise<boolean> {
  try {
    await Deno.stat(file);
    return true;
  } catch (error) {
    return fallbackWhenExpected(error, false, Deno.errors.NotFound);
  }
}

/**
 * The words that refuse a build that has no stamp or is not of this tree, or undefined when it is
 * of this tree: the message of `requireFreshBuild`, for a caller that prints it and stops.
 */
export async function freshBuildRefusal(root: URL, build: URL): Promise<string | undefined> {
  try {
    await requireFreshBuild(root, build);
  } catch (error) {
    // The refusals name why; any other failure is passed on.
    if (error instanceof NotFoundError || error instanceof InvalidOperationError) {
      return error.message;
    }
    throw error;
  }
  return undefined;
}

/**
 * Builds the way the stamp can be trusted: begins (refused when a build is running), runs the
 * build's own steps, and stamps the build when they succeed. When they fail the record is removed,
 * so the next build may begin at once. Answers the exit code of the steps.
 */
export async function guardedBuild(
  root: URL,
  build: URL,
  pending: URL,
  steps: readonly string[],
): Promise<number> {
  await beginStamp(root, pending, build);
  const [command, ...args] = steps;
  const status = await new Deno.Command(command ?? "deno", {
    args,
    cwd: root,
    stdin: "null",
    stdout: "inherit",
    stderr: "inherit",
  }).spawn().status;
  if (!status.success) {
    await unlockBuild(pending);
    return status.code === 0 ? 1 : status.code;
  }
  await finishStamp(pending, build);
  return 0;
}

if (import.meta.main) {
  const root = new URL("../../", import.meta.url);
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const pending = new URL("../../dist/storybook/build-began.json", import.meta.url);
  if (Deno.args[0] === "begin") await beginStamp(root, pending, build);
  else if (Deno.args[0] === "write") await finishStamp(pending, build);
  else if (Deno.args[0] === "unlock") await unlockBuild(pending);
  else if (Deno.args[0] === "guarded") {
    Deno.exit(await guardedBuild(root, build, pending, ["deno", "task", "storybook:build:steps"]));
  } else if (Deno.args[0] === "current") {
    // Exit 0 when there is nothing to build, so `storybook:build` stops there; 1 says why it builds.
    const reason = await staleReason(root, build, pending);
    printLine(
      reason === undefined
        ? "the Storybook build is of this tree: nothing to build"
        : `building, since ${reason}`,
    );
    Deno.exit(reason === undefined ? 0 : 1);
  } else await requireFreshBuild(root, build);
}
