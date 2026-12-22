/**
 * @module
 * Cuts a release on `develop` (docs/releases.md, ADR-0004):
 *
 *     deno task release 0.1.0 [--date 2026-10-04]
 *
 * folds every changeset in `.changeset/` into a new `CHANGELOG.md` section, sets the
 * version of every workspace member, deletes the folded changesets and prints the release
 * notes. `deno run --allow-read tools/release.ts --notes 0.1.0` prints one release's section,
 * which the release workflow uses to publish the GitHub release when a version tag is pushed
 * (docs/architecture/release-builds.md).
 */
import { join } from "@std/path";
import {
  check,
  dictionary,
  fieldsOf,
  list,
  oneOf,
  read,
  text,
  unknownValue,
} from "@notorious/validation";
import { compareVersions } from "@notorious/protocol/releases";
import { printError, printLine } from "./terminal.ts";
import { ArgumentError, FormatError, InvalidOperationError } from "@notorious/validation/errors";

/**
 * The kinds of change a changeset may describe, in the order the changelog lists them.
 */
export const CHANGE_TYPES = ["added", "changed", "fixed", "removed", "security"] as const;

/**
 * One kind of change.
 */
export type ChangeType = (typeof CHANGE_TYPES)[number];

/**
 * One parsed changeset.
 */
export interface Changeset {
  readonly file: string;
  readonly type: ChangeType;
  readonly text: string;
}

/**
 * A changeset's `type`.
 */
const CHANGE_TYPE = oneOf(CHANGE_TYPES);

/**
 * The workspace members a root deno.json lists, as folders.
 */
const WORKSPACE = fieldsOf({ workspace: list(text({ max: 1_000 }), { max: 1_000 }) });

/**
 * A workspace member's version, read from its deno.json.
 */
const MEMBER_VERSION = fieldsOf({ version: text({ max: 100 }) });

/**
 * A deno.json read whole, so its version can be replaced and every other field kept.
 */
const CONFIGURATION = dictionary(unknownValue(), { max: 1_000 });

const HEADINGS: Record<ChangeType, string> = {
  added: "Added",
  changed: "Changed",
  fixed: "Fixed",
  removed: "Removed",
  security: "Security",
};

/**
 * Reads one changeset: a `type:` line between `---` fences, then the description.
 */
export function parseChangeset(file: string, content: string): Changeset {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(content);
  if (match === null) {
    throw new FormatError({
      message: `${file}: a changeset starts with a --- block holding its type`,
    });
  }
  const typeLine = /^type:\s*(\S+)\s*$/m.exec(match[1] ?? "");
  const type = check(CHANGE_TYPE, typeLine?.[1]);
  if (!type.ok) {
    throw new FormatError({ message: `${file}: type must be one of ${CHANGE_TYPES.join(", ")}` });
  }
  const description = (match[2] ?? "").trim().replace(/\s*\r?\n\s*/g, " ");
  if (description === "") throw new FormatError({ message: `${file}: the description is empty` });
  return { file, type: type.value, text: description };
}

/**
 * Compares two versions; negative when `left` is older. Throws on a malformed version. The app's
 * update check orders releases with the same function (#1203).
 */
export { compareVersions };

/**
 * Builds the changelog section for a release.
 */
export function releaseNotes(
  version: string,
  date: string,
  changesets: readonly Changeset[],
): string {
  const lines = [`## ${version} (${date})`, ""];
  for (const type of CHANGE_TYPES) {
    const entries = changesets.filter((changeset) => changeset.type === type);
    if (entries.length === 0) continue;
    lines.push(
      `### ${HEADINGS[type]}`,
      "",
      ...entries.map((changeset) => `- ${changeset.text}`),
      "",
    );
  }
  return lines.join("\n");
}

/**
 * Inserts a section above the newest entry in a changelog, keeping its title.
 */
export function prependSection(changelog: string, section: string): string {
  const title = "# Changelog\n";
  const body = changelog.startsWith(title)
    ? changelog.slice(title.length).replace(/^\n+/, "")
    : changelog;
  return `${title}\n${section}\n${body}`.replace(/\n+$/, "\n");
}

/**
 * The changelog section for `version`, from its heading up to the next release's heading.
 */
export function changelogSection(changelog: string, version: string): string | undefined {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) =>
    line.startsWith(`## ${version} `) || line === `## ${version}`
  );
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return [lines[start], ...(end === -1 ? rest : rest.slice(0, end))].join("\n").trim() + "\n";
}

/**
 * Reads the workspace members from the root deno.json.
 */
async function members(root: string): Promise<string[]> {
  const config = check(WORKSPACE, JSON.parse(await Deno.readTextFile(join(root, "deno.json"))));
  if (!config.ok) throw new FormatError({ message: "deno.json has no workspace list" });
  return config.value.workspace;
}

/**
 * The version every workspace member currently has; throws if they disagree.
 */
export async function currentVersion(root: string): Promise<string> {
  const versions = new Set<string>();
  for (const member of await members(root)) {
    const path = join(root, member, "deno.json");
    const config = check(MEMBER_VERSION, JSON.parse(await Deno.readTextFile(path)));
    if (!config.ok) throw new FormatError({ message: `${member}/deno.json has no version` });
    versions.add(config.value.version);
  }
  if (versions.size !== 1) {
    throw new InvalidOperationError({
      message: `workspace members disagree on the version: ${[...versions].join(", ")}`,
    });
  }
  return [...versions][0] ?? "0.0.0";
}

/**
 * Reads and checks every changeset in `folder`, sorted by file name.
 */
async function readChangesets(folder: string): Promise<Changeset[]> {
  const changesets: Changeset[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (!entry.isFile || !entry.name.endsWith(".md") || entry.name === "README.md") continue;
    changesets.push(parseChangeset(entry.name, await Deno.readTextFile(join(folder, entry.name))));
  }
  return changesets.sort((left, right) => left.file.localeCompare(right.file));
}

/**
 * Every workspace member's deno.json with its version set to `version`, as the text to write,
 * keeping every other field in its order.
 */
async function bumpedConfigurations(
  root: string,
  version: string,
): Promise<{ readonly path: string; readonly text: string }[]> {
  const bumped: { readonly path: string; readonly text: string }[] = [];
  for (const member of await members(root)) {
    const path = join(root, member, "deno.json");
    const config = read(CONFIGURATION, JSON.parse(await Deno.readTextFile(path)), path);
    bumped.push({ path, text: JSON.stringify({ ...config, version }, null, 2) + "\n" });
  }
  return bumped;
}

/**
 * The line a plugin's model entry declares its package's own release on: `release: "0.16.0",`.
 */
const MODEL_RELEASE = /^(\s*release: ")[^"\n]*(",\s*)$/m;

/**
 * The files of a workspace member that may be a plugin's model entry: `model.ts` at its root and
 * each `src/*Model.ts`, those that exist.
 */
async function modelFiles(root: string, member: string): Promise<string[]> {
  const files = [join(root, member, "model.ts")];
  const source = join(root, member, "src");
  try {
    for await (const entry of Deno.readDir(source)) {
      if (entry.isFile && entry.name.endsWith("Model.ts")) files.push(join(source, entry.name));
    }
  } catch (error) {
    // A member with no src folder has no model entries there.
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return files;
}

/**
 * The text of the file at `path`, or undefined when there is no such file.
 */
async function readIfThere(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return undefined;
  }
}

/**
 * Every plugin model entry of the workspace that declares a `release`, with the line set to
 * `version`, as the text to write: a plugin's own release is its package's version, and a test
 * holds them equal (docs/architecture/plugins.md). A file with no such line is left out.
 */
async function bumpedModels(
  root: string,
  version: string,
): Promise<{ readonly path: string; readonly text: string }[]> {
  const bumped: { readonly path: string; readonly text: string }[] = [];
  for (const member of await members(root)) {
    for (const path of await modelFiles(root, member)) {
      const text = await readIfThere(path);
      if (text === undefined || !MODEL_RELEASE.test(text)) continue;
      bumped.push({ path, text: text.replace(MODEL_RELEASE, `$1${version}$2`) });
    }
  }
  return bumped;
}

/**
 * Runs the release in `root`. Returns the release notes.
 */
export async function release(root: string, version: string, date: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new ArgumentError({ message: `not a date: ${date}` });
  }
  const current = await currentVersion(root);
  if (compareVersions(version, current) <= 0) {
    throw new ArgumentError({
      message: `${version} must be newer than the current version ${current}`,
    });
  }
  // Every changeset and every member's deno.json is read and checked before anything is
  // written, so a bad one stops the release with the changelog and the versions untouched.
  const folder = join(root, ".changeset");
  const changesets = await readChangesets(folder);
  if (changesets.length === 0) {
    throw new InvalidOperationError({ message: "there are no changesets to release" });
  }
  const notes = releaseNotes(version, date, changesets);
  const configurations = [
    ...await bumpedConfigurations(root, version),
    ...await bumpedModels(root, version),
  ];

  const changelogPath = join(root, "CHANGELOG.md");
  let changelog = "# Changelog\n";
  try {
    changelog = await Deno.readTextFile(changelogPath);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  await Deno.writeTextFile(changelogPath, prependSection(changelog, notes));
  for (const { path, text } of configurations) await Deno.writeTextFile(path, text);
  for (const changeset of changesets) await Deno.remove(join(folder, changeset.file));
  return notes;
}

async function printNotes(version: string): Promise<void> {
  const section = changelogSection(await Deno.readTextFile("CHANGELOG.md"), version);
  if (section === undefined) {
    printError(`Release: CHANGELOG.md has no section for ${version}`);
    Deno.exit(1);
  }
  printLine(section);
}

if (import.meta.main && Deno.args[0] === "--notes") {
  await printNotes(Deno.args[1] ?? "");
} else if (import.meta.main) {
  const [version, flag, dateArg] = Deno.args;
  if (version === undefined) {
    printError("usage: deno task release <version> [--date YYYY-MM-DD]");
    Deno.exit(2);
  }
  const date = flag === "--date" && dateArg !== undefined
    ? dateArg
    : new Date().toISOString().slice(0, 10);
  try {
    printLine(await release(Deno.cwd(), version, date));
  } catch (error) {
    printError(`Release: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
