/**
 * @module
 * What the three installer tools share (ADR-0654): the version check, the names an installer's
 * file may take, a staging tree written from a plan of entries, a runner for the platform's own
 * packaging program, and the checksum file written beside an installer.
 *
 * An installer is made from the build the package task already checked and, for macOS, signed ad
 * hoc. The tools in this family never build the app themselves: `deno task package:windows`,
 * `package:mac` and `package:linux` do, and `installer:windows`, `installer:mac` and
 * `installer:linux` take what those left in `dist/`.
 *
 * ```mermaid
 * flowchart LR
 *   Package[package task: build in dist/] --> Plan[a plan of staged entries]
 *   Plan --> Refuse{every path safe?}
 *   Refuse -->|no| Stop[ArgumentError, nothing written]
 *   Refuse -->|yes| Stage[staging tree in dist/]
 *   Stage --> Tool[iscc, hdiutil, dpkg-deb or appimagetool]
 *   Tool --> Sum[installer and its .sha256]
 * ```
 */
import { dirname, join } from "@std/path";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  NotFoundError,
} from "@notorious/validation/errors";
import { compareVersions } from "./release.ts";
import { checksumText } from "./packageWindows.ts";

/**
 * The shape of a version an installer is named for: three numbers.
 */
export const INSTALLER_VERSION_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/**
 * Checks a version is three numbers and not `0.0.0`, which names no release, and answers it.
 * Throws an `ArgumentError` on anything else, so no shell character, quote or path separator can
 * reach a file name, a script or a control file.
 */
export function installerVersion(version: string): string {
  if (!INSTALLER_VERSION_PATTERN.test(version)) {
    throw new ArgumentError({
      message: `${JSON.stringify(version).slice(0, 40)} is not a version of the form X.Y.Z`,
    });
  }
  if (compareVersions(version, "0.0.0") === 0) {
    throw new InvalidOperationError({
      message: "the version is 0.0.0, which names no release; cut a release first",
    });
  }
  return version;
}

/**
 * One entry of a staging tree: where it goes, its Unix mode, and what fills it.
 */
export type StagedEntry =
  | {
    /**
     * A folder, such as `opt/notorious`.
     */
    readonly kind: "directory";
    /**
     * The path inside the tree, with forward slashes.
     */
    readonly path: string;
    /**
     * The folder's mode, normally 0o755.
     */
    readonly mode: number;
  }
  | {
    /**
     * A file copied from `source`, an absolute path.
     */
    readonly kind: "file";
    /**
     * The path inside the tree, with forward slashes.
     */
    readonly path: string;
    /**
     * The file's mode: 0o755 for a program, 0o644 for the rest.
     */
    readonly mode: number;
    /**
     * Where the bytes are read from.
     */
    readonly source: string;
  }
  | {
    /**
     * A file whose bytes are given, such as a control file or a launcher script.
     */
    readonly kind: "text";
    /**
     * The path inside the tree, with forward slashes.
     */
    readonly path: string;
    /**
     * The file's mode.
     */
    readonly mode: number;
    /**
     * The file's text, written with Unix line ends.
     */
    readonly text: string;
  }
  | {
    /**
     * A symbolic link to `target`, which is stored as given.
     */
    readonly kind: "symlink";
    /**
     * The path inside the tree, with forward slashes.
     */
    readonly path: string;
    /**
     * What the link points at.
     */
    readonly target: string;
  };

/**
 * The problem with a path inside a staging tree, or undefined when it is safe: it must be
 * relative, use forward slashes, hold no empty, `.` or `..` part, no control character and no
 * backslash, and stay under 200 characters.
 */
export function stagedPathProblem(path: string): string | undefined {
  if (path === "" || path.length > 200) return "the path is empty or longer than 200 characters";
  if (path.startsWith("/")) return "the path is absolute";
  if ([...path].some((character) => (character.codePointAt(0) ?? 0) < 0x20 || character === "\\")) {
    return "the path holds a control character or a backslash";
  }
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return "the path holds an empty, . or .. part";
  }
  return undefined;
}

/**
 * The problems with a plan of staged entries: an unsafe path, a path written twice, or a file
 * whose parent folder the plan does not make first. None means the plan can be written.
 */
export function stagingPlanProblems(entries: readonly StagedEntry[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const folders = new Set<string>([""]);
  for (const entry of entries) {
    const problem = stagedPathProblem(entry.path);
    if (problem !== undefined) {
      problems.push(`${JSON.stringify(entry.path).slice(0, 80)}: ${problem}`);
      continue;
    }
    if (seen.has(entry.path)) problems.push(`${entry.path} is staged twice`);
    seen.add(entry.path);
    const parent = entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : "";
    if (!folders.has(parent)) problems.push(`${entry.path} comes before its folder ${parent}`);
    if (entry.kind === "directory") folders.add(entry.path);
  }
  return problems;
}

/**
 * Makes a symbolic link at `path` pointing at `target`.
 */
export type LinkMaker = (target: string, path: string) => Promise<void>;

/**
 * Writes a plan into an empty `destination`, replacing one an earlier run left. The plan is
 * checked first and nothing is written when it has a problem. Modes are set on every system but
 * Windows, which has none; a link is made only where the system makes links.
 */
export async function writeStagingTree(
  destination: string,
  entries: readonly StagedEntry[],
  link: LinkMaker = (target, path) => Deno.symlink(target, path),
): Promise<void> {
  const problems = stagingPlanProblems(entries);
  if (problems.length > 0) {
    throw new ArgumentError({ message: `the staging plan is refused:\n${problems.join("\n")}` });
  }
  await Deno.remove(destination, { recursive: true }).catch((error) => {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  });
  await Deno.mkdir(destination, { recursive: true });
  const setMode = Deno.build.os !== "windows";
  for (const entry of entries) {
    const target = join(destination, ...entry.path.split("/"));
    if (entry.kind === "directory") {
      await Deno.mkdir(target);
    } else if (entry.kind === "symlink") {
      await link(entry.target, target);
    } else {
      await Deno.mkdir(dirname(target), { recursive: true });
      if (entry.kind === "file") await copyStagedFile(entry.source, target);
      else await Deno.writeTextFile(target, entry.text);
    }
    if (entry.kind !== "symlink" && setMode) await Deno.chmod(target, entry.mode);
  }
}

/**
 * Copies one file into the tree, naming the source when it is missing.
 */
async function copyStagedFile(source: string, target: string): Promise<void> {
  try {
    await Deno.copyFile(source, target);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    throw new NotFoundError({ message: `${source} is missing`, cause: error });
  }
}

/**
 * Starts a program and answers its exit code, so a test can stand in for the real tool.
 */
export type RunTool = (
  program: string,
  args: readonly string[],
  environment?: Readonly<Record<string, string>>,
) => Promise<number>;

/**
 * Runs a program with its output shown. A program that is not installed throws a `NotFoundError`
 * that names it; the program's own exit code is for the caller to judge.
 */
export async function runTool(
  program: string,
  args: readonly string[],
  environment: Readonly<Record<string, string>> = {},
): Promise<number> {
  try {
    const { code } = await new Deno.Command(program, {
      args: [...args],
      env: { ...environment },
      stdout: "inherit",
      stderr: "inherit",
    }).output();
    return code;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    throw new NotFoundError({
      message: `${program.split(/[\\/]/).at(-1) ?? "the program"} was not found; install it first`,
      cause: error,
    });
  }
}

/**
 * Runs a tool and throws an `IOError` naming it when it does not exit 0.
 */
export async function runChecked(
  run: RunTool,
  program: string,
  args: readonly string[],
  environment?: Readonly<Record<string, string>>,
): Promise<void> {
  const code = await run(program, args, environment);
  if (code !== 0) {
    const name = program.split(/[\\/]/).at(-1) ?? "the program";
    throw new IOError({ message: `${name} failed with exit code ${code}` });
  }
}

/**
 * What an installer run wrote.
 */
export interface InstallerResult {
  /**
   * The installer's path.
   */
  readonly installer: string;
  /**
   * The checksum file's path.
   */
  readonly checksum: string;
  /**
   * The installer's size in bytes.
   */
  readonly size: number;
}

/**
 * Writes the `.sha256` beside an installer a tool made, in the form `sha256sum --check` reads,
 * and answers the result. Throws a `NotFoundError` when the tool left no file.
 */
export async function writeInstallerChecksum(
  installer: string,
  name: string,
): Promise<InstallerResult> {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await Deno.readFile(installer);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    throw new NotFoundError({ message: `${name} was not written`, cause: error });
  }
  if (bytes.length === 0) throw new IOError({ message: `${name} is empty` });
  const checksum = `${installer}.sha256`;
  await Deno.writeTextFile(checksum, await checksumText(bytes, name));
  return { installer, checksum, size: bytes.length };
}

/**
 * Reads the value after a flag, throwing an `ArgumentError` when it is missing.
 */
export function flagValue(args: readonly string[], index: number): string {
  const value = args[index + 1];
  if (value === undefined) {
    throw new ArgumentError({ message: `${args[index] ?? "the flag"} needs a value` });
  }
  return value;
}
