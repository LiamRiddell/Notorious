/**
 * @module
 * Packs the macOS download (ADR-0651, docs/features/install-macos.md):
 *
 *     deno task package:mac --version 0.35.3 [--arch arm64|x64] [--skip-build]
 *
 * removes `dist/notorious.app`, builds the app into it through `deno task build:mac <arch>`
 * (`tools/desktopApp.ts build macos <arch>`, cross-built with `--target` when run off a Mac), and
 * writes `dist/notorious-<version>-macos-<arch>.zip` with a `.sha256` file beside it. The zip holds
 * the `notorious.app` bundle `deno desktop` wrote, every file in it, plus `LICENSE` and
 * `THIRD_PARTY_NOTICES.md` beside the bundle, which the AGPL and the fonts' licenses ask every copy
 * to carry. The bundle is walked, not listed, because its files are `deno desktop`'s to choose; a
 * link, or anything outside `Contents/`, is refused, since it may be a file a newer `deno desktop`
 * needs the app to carry and the writer would lose. The zip is written by the repository's own
 * writer (`tools/zipArchive.ts`), which sets each file's Unix mode itself (the launcher and the
 * runtime library 0755, the rest 0644), because a file made on Windows has no executable bit. The
 * version is the desktop app's (`apps/desktop/deno.json`), stamped into the bundle's `Info.plist`
 * beside `LSMinimumSystemVersion`, which is set from the highest minimum the bundle's own binaries
 * state in their Mach-O load commands (`tools/machO.ts`, #3932); `--version` names the one
 * expected, and a mismatch or `0.0.0` is refused.
 *
 * The build is not signed with an identity (ADR-0347, ADR-0651). Apple silicon refuses to run code
 * that carries no signature at all, so on a Mac the bundle gets an ad-hoc signature (`codesign
 * --sign -`, which names no one and needs no secret) before it is zipped; off a Mac it is left as
 * `deno desktop` wrote it. Gatekeeper still asks the person to confirm the first start.
 *
 * ```mermaid
 * flowchart LR
 *   Build[dist/notorious.app from deno desktop] --> Check{only files under Contents?}
 *   Check -->|no| Refuse[refuse, nothing written]
 *   Check -->|yes| Stamp[stamp the version into Info.plist]
 *   Stamp --> Sign{on a Mac?}
 *   Sign -->|yes| Adhoc[ad-hoc codesign and verify]
 *   Sign -->|no| Zip
 *   Adhoc --> Zip[notorious.app and the notices, modes set] --> Sum[.sha256 beside it]
 * ```
 */
import { refuseMarkerInBuild } from "./devFeedback/exclusion.ts";
import { join } from "@std/path";
import { check, oneOf } from "@notorious/validation";
import {
  ArgumentError,
  FormatError,
  InvalidOperationError,
  IOError,
  NotFoundError,
} from "@notorious/validation/errors";
import { type MacArchitecture, MACOS_ARCHITECTURES } from "./desktopApp.ts";
import { compareVersions } from "./release.ts";
import { checksumText, desktopVersion } from "./packageWindows.ts";
import { printError, printLine } from "./terminal.ts";
import { zipArchive, type ZipEntry } from "./zipArchive.ts";
import { fileSource, isHigher, machOMinimum, type MacVersion, versionText } from "./machO.ts";

/**
 * Where `deno task build:mac` writes the app, from the repository's root.
 */
export const MAC_BUILD_FOLDER = join("dist", "notorious.app");

/**
 * The folder the zip and its checksum are written into, from the repository's root.
 */
export const MAC_OUTPUT_FOLDER = "dist";

/**
 * The bundle's name inside the zip, so it unpacks into one `notorious.app`.
 */
export const MAC_APP_NAME = "notorious.app";

/**
 * The files the zip carries beside the bundle, from the repository's root.
 */
export const MAC_REPOSITORY_FILES: readonly string[] = ["LICENSE", "THIRD_PARTY_NOTICES.md"];

/**
 * The mode of a program or library, and of every other file, in the zip.
 */
export const MAC_PROGRAM_MODE = 0o755;

/**
 * The mode of every file that is not a program.
 */
export const MAC_FILE_MODE = 0o644;

/**
 * The most files a bundle may hold. A bundle `deno desktop` writes holds a handful; a runaway
 * folder is refused before it is read.
 */
export const MAC_MAXIMUM_FILES = 2_000;

const ARCHITECTURE = oneOf(MACOS_ARCHITECTURES);
const EXECUTABLE_KEY = /<key>CFBundleExecutable<\/key>\s*<string>([^<>]*)<\/string>/;

/**
 * The zip's file name for a version and an architecture: `notorious-0.35.3-macos-arm64.zip`.
 * Throws on a malformed version and on `0.0.0`, which names no release.
 */
export function macPackageName(version: string, architecture: MacArchitecture): string {
  if (compareVersions(version, "0.0.0") === 0) {
    throw new InvalidOperationError({
      message: "the version is 0.0.0, which names no release; cut a release first",
    });
  }
  return `notorious-${version}-macos-${architecture}.zip`;
}

/**
 * One entry of the bundle, as `walkBundle` lists it: its path under `notorious.app` with forward
 * slashes, and whether it is a file, a folder or something else (a link).
 */
export interface MacBundleEntry {
  /**
   * The path under the bundle, such as `Contents/MacOS/notorious`.
   */
  readonly path: string;
  /**
   * What the entry is: a regular file, a folder, or a link or other special entry.
   */
  readonly kind: "file" | "folder" | "other";
}

/**
 * The launcher's name, which the bundle's `Info.plist` gives as `CFBundleExecutable`. Throws a
 * `FormatError` when the plist names none, or one that is not a plain file name.
 */
export function bundleExecutable(plist: string): string {
  const name = EXECUTABLE_KEY.exec(plist)?.[1]?.trim() ?? "";
  const control = [...name].some((character) => (character.codePointAt(0) ?? 0) < 0x20);
  if (name === "" || name.length > 100 || control || /[\\/:]/.test(name) || name.startsWith(".")) {
    throw new FormatError({ message: "Info.plist names no usable CFBundleExecutable" });
  }
  return name;
}

/**
 * Sets the bundle's two version strings, `CFBundleShortVersionString` and `CFBundleVersion`, to
 * `version`, so Finder and About show the release and not `deno desktop`'s `1.0`. Throws a
 * `FormatError` when either key is missing, and an `ArgumentError` when the version is not three
 * numbers, so nothing written into a plist can break its XML.
 */
export function stampBundleVersion(plist: string, version: string): string {
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) {
    throw new ArgumentError({ message: `${JSON.stringify(version).slice(0, 40)} is not X.Y.Z` });
  }
  let stamped = plist;
  for (const key of ["CFBundleShortVersionString", "CFBundleVersion"]) {
    const pattern = new RegExp(`(<key>${key}</key>\\s*<string>)[^<>]*(</string>)`);
    if (!pattern.test(stamped)) {
      throw new FormatError({ message: `Info.plist has no ${key}` });
    }
    stamped = stamped.replace(
      pattern,
      (_whole, before: string, after: string) => `${before}${version}${after}`,
    );
  }
  return stamped;
}

/**
 * Sets the bundle's `LSMinimumSystemVersion` to `minimum`, the lowest macOS its binaries say they
 * run on, so the promise Finder checks before opening the app is the one the binaries keep (#3932).
 * Throws a `FormatError` when the key is missing and an `ArgumentError` when the version is not
 * two or three numbers, so nothing written into a plist can break its XML.
 */
export function stampMinimumSystem(plist: string, minimum: string): string {
  if (!/^\d{1,3}\.\d{1,3}(\.\d{1,3})?$/.test(minimum)) {
    throw new ArgumentError({ message: `${JSON.stringify(minimum).slice(0, 40)} is not X.Y` });
  }
  const pattern = /(<key>LSMinimumSystemVersion<\/key>\s*<string>)[^<>]*(<\/string>)/;
  if (!pattern.test(plist)) {
    throw new FormatError({ message: "Info.plist has no LSMinimumSystemVersion" });
  }
  return plist.replace(
    pattern,
    (_whole, before: string, after: string) => `${before}${minimum}${after}`,
  );
}

/**
 * The lowest macOS the bundle's binaries say they run on: the highest minimum among the Mach-O
 * files under `Contents/MacOS/` (their load commands are read, never the whole file; a universal
 * file counts every program in it). Throws a `FormatError` when no file there states one, since
 * the plist would then promise a version nothing backs, and when a binary is damaged.
 */
export function bundleMinimumMacOS(
  bundle: string,
  listed: readonly MacBundleEntry[],
): string {
  let highest: MacVersion | null = null;
  for (const entry of listed) {
    if (entry.kind !== "file" || !entry.path.startsWith("Contents/MacOS/")) continue;
    using source = fileSource(join(bundle, ...entry.path.split("/")));
    const found = machOMinimum(source);
    if (found !== null && (highest === null || isHigher(found, highest))) highest = found;
  }
  if (highest === null) {
    throw new FormatError({ message: "no binary in the bundle states a lowest macOS version" });
  }
  return versionText(highest);
}

/**
 * The mode a bundle file has in the zip: 0755 for the programs and libraries (everything under
 * `Contents/MacOS/`, and any `.dylib` or `.so`), 0644 for the rest.
 */
export function macFileMode(path: string): number {
  const program = path.startsWith("Contents/MacOS/") || /\.(dylib|so)$/.test(path);
  return program ? MAC_PROGRAM_MODE : MAC_FILE_MODE;
}

/**
 * The problems with a bundle's entries: no `Contents/Info.plist`, no launcher, a link or other
 * special entry, a path outside `Contents/`, or more files than `MAC_MAXIMUM_FILES`. None means
 * the zip can be made, and holds every file the build wrote.
 */
export function macBundleProblems(
  entries: readonly MacBundleEntry[],
  executable: string | undefined,
): string[] {
  const problems: string[] = [];
  const files = entries.filter((entry) => entry.kind === "file");
  const has = (path: string) => files.some((entry) => entry.path === path);
  if (!has("Contents/Info.plist")) problems.push(`Contents/Info.plist is missing from the bundle`);
  if (executable !== undefined && !has(`Contents/MacOS/${executable}`)) {
    problems.push(`Contents/MacOS/${executable} is missing from the bundle`);
  }
  if (files.length > MAC_MAXIMUM_FILES) {
    problems.push(`the bundle holds more than ${MAC_MAXIMUM_FILES} files`);
  }
  for (const entry of entries) {
    if (entry.kind === "other") {
      problems.push(`${entry.path} in the bundle is a link or special file, which is not packed`);
    } else if (entry.path !== "Contents" && !entry.path.startsWith("Contents/")) {
      problems.push(`${entry.path} in the bundle is outside Contents/`);
    }
  }
  return problems;
}

/**
 * Lists a bundle folder, every file and folder under it, sorted by path so the zip is the same
 * every time. A missing folder lists nothing, so the missing launcher is what gets reported. Stops
 * at `MAC_MAXIMUM_FILES + 1` files, enough to refuse a runaway folder without reading it all.
 */
export async function walkBundle(folder: string): Promise<MacBundleEntry[]> {
  const entries: MacBundleEntry[] = [];
  const visit = async (directory: string, prefix: string): Promise<void> => {
    for await (const entry of Deno.readDir(directory)) {
      if (entries.length > MAC_MAXIMUM_FILES) return;
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory) {
        entries.push({ path, kind: "folder" });
        await visit(join(directory, entry.name), path);
      } else {
        entries.push({ path, kind: entry.isFile ? "file" : "other" });
      }
    }
  };
  try {
    await visit(folder, "");
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return entries.sort((
    left,
    right,
  ) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

/**
 * Reads a bundle's `Info.plist` and names its launcher, or answers undefined when the plist is
 * missing so the problem list can say so.
 */
async function readExecutable(bundle: string): Promise<string | undefined> {
  try {
    return bundleExecutable(await Deno.readTextFile(join(bundle, "Contents", "Info.plist")));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

/**
 * The zip's entries: each file of the bundle under `notorious.app/` with its mode, then the
 * license and the notices from the repository. A repository file that is missing is refused with
 * a `NotFoundError` naming it.
 */
export async function macEntries(
  root: string,
  bundle: string,
  bundleEntries: readonly MacBundleEntry[],
): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  for (const entry of bundleEntries) {
    if (entry.kind !== "file") continue;
    entries.push({
      name: `${MAC_APP_NAME}/${entry.path}`,
      content: await Deno.readFile(join(bundle, ...entry.path.split("/"))),
      mode: macFileMode(entry.path),
    });
  }
  for (const name of MAC_REPOSITORY_FILES) {
    try {
      entries.push({
        name,
        content: await Deno.readFile(join(root, name)),
        mode: MAC_FILE_MODE,
      });
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      throw new NotFoundError({ message: `${name} is missing from the repository`, cause: error });
    }
  }
  return entries;
}

/**
 * Starts a program and answers its exit code, so a test can stand in for `codesign`.
 */
export type RunProgram = (program: string, args: readonly string[]) => Promise<number>;

/**
 * Runs a program with its output shown, the way the build runs `deno`.
 */
export async function runProgram(program: string, args: readonly string[]): Promise<number> {
  const { code } = await new Deno.Command(program, {
    args: [...args],
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  return code;
}

/**
 * Signs the bundle ad hoc and verifies it: `codesign --force --deep --sign -`, which gives the
 * code a signature that names no one, then `codesign --verify --deep --strict`. Apple silicon runs
 * no code without a signature, so this is what lets the unsigned download start at all
 * (ADR-0651); it is not the identity signing ADR-0347 holds back. Throws an `IOError` when either
 * step fails.
 */
export async function signAdHoc(bundle: string, run: RunProgram = runProgram): Promise<void> {
  const steps: ReadonlyArray<readonly string[]> = [
    ["--force", "--deep", "--sign", "-", bundle],
    ["--verify", "--deep", "--strict", bundle],
  ];
  for (const args of steps) {
    const code = await run("codesign", args);
    if (code !== 0) {
      throw new IOError({ message: `codesign ${args[0]} failed with exit code ${code}` });
    }
  }
}

/**
 * What a package run wrote.
 */
export interface MacPackageResult {
  /**
   * The zip's path.
   */
  readonly archive: string;
  /**
   * The checksum file's path.
   */
  readonly checksum: string;
  /**
   * The zip's size in bytes.
   */
  readonly size: number;
  /**
   * True when the bundle was signed ad hoc before it was zipped.
   */
  readonly adHocSigned: boolean;
}

/**
 * How a package run is asked to behave beyond the version.
 */
export interface MacPackageOptions {
  /**
   * The version the zip must carry; the desktop app's own when left out.
   */
  readonly version?: string;
  /**
   * The processor kind the bundle was built for, which names the zip.
   */
  readonly architecture: MacArchitecture;
  /**
   * True on a Mac, where the bundle is signed ad hoc and verified before it is zipped.
   */
  readonly adHocSign: boolean;
  /**
   * Starts `codesign`; the real one unless a test stands in.
   */
  readonly run?: RunProgram;
}

/**
 * Packs a built app: checks the bundle holds only files under `Contents/`, stamps the version and
 * the lowest macOS its binaries state into its `Info.plist`, signs it ad hoc when asked, then writes the zip and its checksum into `dist`.
 * Nothing is written when a check fails, and an archive half written by a failure is removed.
 */
export async function packageMac(
  root: string,
  options: MacPackageOptions,
): Promise<MacPackageResult> {
  const version = await desktopVersion(root, options.version);
  const name = macPackageName(version, options.architecture);
  const bundle = join(root, MAC_BUILD_FOLDER);
  const listed = await walkBundle(bundle);
  const problems = macBundleProblems(listed, await readExecutable(bundle));
  if (problems.length > 0) {
    throw new InvalidOperationError({
      message: `the build cannot be packed:\n${problems.join("\n")}`,
    });
  }
  // The dev feedback overlay must never ship (ADR-0562): a build that holds its marker is refused.
  await refuseMarkerInBuild(
    listed.filter((entry) => entry.kind === "file" && entry.path.startsWith("Contents/MacOS/"))
      .map((entry) => join(bundle, ...entry.path.split("/"))),
  );
  const plist = join(bundle, "Contents", "Info.plist");
  const minimum = bundleMinimumMacOS(bundle, listed);
  const stamped = stampBundleVersion(await Deno.readTextFile(plist), version);
  await Deno.writeTextFile(plist, stampMinimumSystem(stamped, minimum));
  if (options.adHocSign) await signAdHoc(bundle, options.run);
  // Signing adds a `Contents/_CodeSignature` folder, so the bundle is listed again for the zip.
  const entries = await macEntries(root, bundle, await walkBundle(bundle));
  const archive = join(root, MAC_OUTPUT_FOLDER, name);
  const bytes = await zipArchive(entries);
  await Deno.writeFile(archive, bytes);
  await Deno.writeTextFile(`${archive}.sha256`, await checksumText(bytes, name));
  return {
    archive,
    checksum: `${archive}.sha256`,
    size: bytes.length,
    adHocSigned: options.adHocSign,
  };
}

/**
 * The options the task takes.
 */
export interface MacTaskOptions {
  /**
   * The version the zip must carry, from `--version`.
   */
  readonly version?: string;
  /**
   * The architecture to build and pack, from `--arch`; Apple silicon when left out.
   */
  readonly architecture: MacArchitecture;
  /**
   * True with `--skip-build`: pack the build already in `dist/notorious.app`.
   */
  readonly skipBuild: boolean;
}

/**
 * Reads the value of `--arch`: `arm64` or `x64`. Throws an `ArgumentError` on anything else.
 */
function readArchitecture(value: string): MacArchitecture {
  const read = check(ARCHITECTURE, value, "the architecture");
  if (!read.ok) throw new ArgumentError({ message: `--arch ${read.problem.message}` });
  return read.value;
}

/**
 * Reads the task's arguments: `--version X.Y.Z`, `--arch arm64|x64` and `--skip-build`, in any
 * order. Throws an `ArgumentError` on anything else, so a typo is not ignored.
 */
export function parseMacOptions(args: readonly string[]): MacTaskOptions {
  let version: string | undefined;
  let architecture: MacArchitecture = "arm64";
  let skipBuild = false;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    // A flag with no value, then the two that take one, then anything else is a typo.
    if (argument === "--skip-build") {
      skipBuild = true;
      continue;
    }
    if (argument !== "--version" && argument !== "--arch") {
      throw new ArgumentError({
        message: `unknown argument ${
          JSON.stringify(argument).slice(0, 80)
        }; use --version X.Y.Z, --arch arm64|x64 or --skip-build`,
      });
    }
    const value = args[index + 1];
    if (value === undefined) throw new ArgumentError({ message: `${argument} needs a value` });
    index++;
    if (argument === "--version") version = value;
    else architecture = readArchitecture(value);
  }
  return version === undefined ? { architecture, skipBuild } : { version, architecture, skipBuild };
}

/**
 * The arguments `deno` takes to build the bundle for an architecture.
 */
export function macBuildArguments(architecture: MacArchitecture): string[] {
  return ["task", "build:mac", architecture];
}

/**
 * Builds the app from a clean `dist/notorious.app` through `deno task build:mac`.
 */
async function build(root: string, architecture: MacArchitecture): Promise<void> {
  const { code } = await new Deno.Command(Deno.execPath(), {
    args: macBuildArguments(architecture),
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (code !== 0) {
    throw new IOError({ message: `deno task build:mac failed with exit code ${code}` });
  }
}

if (import.meta.main) {
  try {
    const root = Deno.cwd();
    const options = parseMacOptions(Deno.args);
    // Refuse a wrong version before spending minutes on a build.
    macPackageName(await desktopVersion(root, options.version), options.architecture);
    if (!options.skipBuild) await build(root, options.architecture);
    const result = await packageMac(root, {
      ...options,
      adHocSign: Deno.build.os === "darwin",
    });
    printLine(
      result.adHocSigned
        ? "The app is signed ad hoc, which names no one: this build is unsigned (ADR-0347)."
        : "The app is not signed: it was built off a Mac, so Gatekeeper will ask to confirm it.",
    );
    printLine(`Packed ${result.archive} (${result.size} bytes) and ${result.checksum}.`);
  } catch (error) {
    printError(`package:mac: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
