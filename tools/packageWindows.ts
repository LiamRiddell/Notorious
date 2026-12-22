/**
 * @module
 * Packs the Windows download (docs/releases.md, docs/architecture/desktop-shell.md):
 *
 *     deno task package:windows [--version 0.7.0] [--skip-build]
 *
 * removes `dist/notorious`, builds the app into it through `deno task build:windows`, and
 * writes `dist/notorious-<version>-windows-x64.zip` with a `.sha256` file beside it. The zip
 * holds exactly the files in `PACKAGE_FILES`: the launcher, the runtime library and the icon
 * from the build, and `LICENSE` and `THIRD_PARTY_NOTICES.md` from the repository, which the
 * AGPL and the fonts' licenses ask every copy to carry. The zip is made from that list, never
 * from the folder, so a `*.WebView2` browser profile is never packed: `deno desktop` leaves
 * one from its own `laufey_webview.exe` in every build, and each run of the app adds
 * `notorious.exe.WebView2`, which holds that run's page storage. Those profiles and the two
 * markers `deno desktop` writes are passed over; any other entry is refused, since it may be a
 * file a newer `deno desktop` needs the app to carry. The version is the desktop app's
 * (`apps/desktop/deno.json`), the one the release workflow tags; `--version` names the one
 * expected, and a mismatch or `0.0.0` is refused.
 *
 * The build is signed when a signing provider is configured through environment variables
 * (`tools/signingProvider.ts`, ADR-0346): a PFX certificate (`WINDOWS_CERTIFICATE` and
 * `WINDOWS_CERTIFICATE_PASSWORD`, ADR-0341), SignPath (the `SIGNPATH_` variables), or files an
 * earlier CI step signed (`WINDOWS_SIGNING_PROVIDER=presigned`). Whichever signs, the task then
 * runs `signtool verify /pa` on `notorious.exe` and `notorious.dll` before the zip is made from
 * them. With no provider configured the task prints that the build is unsigned and goes on; with
 * a provider's variables half set, or two providers' variables set and none named, it refuses.
 */
import { refuseMarkerInBuild } from "./devFeedback/exclusion.ts";
import { join } from "@std/path";
import { check, fieldsOf, text } from "@notorious/validation";
import { compareVersions } from "./release.ts";
import { findSigntool, MACHINE_SEARCH, MACHINE_TOOLS, type SigningTools } from "./signWindows.ts";
import {
  readSigningPlan,
  type SigningPlan,
  signWithPlan,
  UNSIGNED_PROVIDER_NOTICE,
} from "./signingProvider.ts";
import { printError, printLine } from "./terminal.ts";
import { zipArchive, type ZipEntry } from "./zipArchive.ts";
import {
  ArgumentError,
  FormatError,
  InvalidOperationError,
  IOError,
  NotFoundError,
} from "@notorious/validation/errors";

/**
 * Where a packed file comes from: the build folder or the repository's root.
 */
export type PackageSource = "build" | "repository";

/**
 * One file the Windows download holds.
 */
export interface PackageFile {
  /**
   * The file's name, both where it is read and inside the zip.
   */
  readonly name: string;
  /**
   * Where it is read from.
   */
  readonly source: PackageSource;
}

/**
 * Every file the Windows download holds, in the order the zip lists them, and nothing else.
 */
export const PACKAGE_FILES: readonly PackageFile[] = [
  { name: "notorious.exe", source: "build" },
  { name: "notorious.dll", source: "build" },
  { name: "AppIcon.ico", source: "build" },
  { name: "LICENSE", source: "repository" },
  { name: "THIRD_PARTY_NOTICES.md", source: "repository" },
];

/**
 * The folder `deno task build:windows` writes the app into, from the repository's root.
 */
export const BUILD_FOLDER = join("dist", "notorious");

/**
 * The folder the zip and its checksum are written into, from the repository's root.
 */
export const OUTPUT_FOLDER = "dist";

/**
 * The desktop app's version, read from its deno.json.
 */
const DESKTOP_VERSION = fieldsOf({ version: text({ max: 100 }) });

/**
 * The zip's file name for a version: `notorious-0.7.0-windows-x64.zip`. Throws on a
 * malformed version and on `0.0.0`, which names no release.
 */
export function packageName(version: string): string {
  if (compareVersions(version, "0.0.0") === 0) {
    throw new InvalidOperationError({
      message: "the version is 0.0.0, which names no release; cut a release first",
    });
  }
  return `notorious-${version}-windows-x64.zip`;
}

/**
 * One entry of the build folder, as `Deno.readDir` lists it.
 */
export interface FolderEntry {
  /**
   * The entry's name.
   */
  readonly name: string;
  /**
   * True for a file, false for a folder or a link.
   */
  readonly isFile: boolean;
}

/**
 * The marker files `deno desktop` writes into its output folder, which the app does not read:
 * `.deno-desktop-app`, empty, and `.downloaded`, which names the webview runtime's version.
 */
export const BUILD_MARKERS: readonly string[] = [".deno-desktop-app", ".downloaded"];

/**
 * True for a WebView2 browser profile folder, `<program>.exe.WebView2`, matched ignoring case
 * as Windows names files.
 */
export function isWebViewProfile(name: string): boolean {
  return /\.webview2$/i.test(name);
}

/**
 * The problems with a build folder's entries: a packed file that is missing or is not a
 * file, or an entry that is neither packed, a WebView2 profile nor a `deno desktop` marker.
 * None means every file the zip packs is there and nothing unknown is left out of it.
 */
export function buildFolderProblems(entries: readonly FolderEntry[]): string[] {
  const problems: string[] = [];
  const expected = PACKAGE_FILES.filter((file) => file.source === "build").map((file) => file.name);
  const repositoryFiles = PACKAGE_FILES.filter((file) => file.source === "repository").map((file) =>
    file.name
  );
  for (const name of expected) {
    const entry = entries.find((candidate) => candidate.name === name);
    if (entry === undefined) problems.push(`${name} is missing from ${BUILD_FOLDER}`);
    else if (!entry.isFile) problems.push(`${name} in ${BUILD_FOLDER} is not a file`);
  }
  for (const entry of entries) {
    if (expected.includes(entry.name) || BUILD_MARKERS.includes(entry.name)) continue;
    // build:windows also copies the license and notices beside the exe; the zip packs them
    // from the repository, so a copy in the folder is expected, not unknown (#1201).
    if (repositoryFiles.includes(entry.name) && entry.isFile) continue;
    if (isWebViewProfile(entry.name) && !entry.isFile) continue;
    problems.push(
      `${entry.name} in ${BUILD_FOLDER} is not in PACKAGE_FILES; add it there or remove it`,
    );
  }
  return problems;
}

/**
 * The desktop app's version, from `apps/desktop/deno.json`. When `expected` is given the
 * two must match, so a release never attaches a zip named for another version.
 */
export async function desktopVersion(root: string, expected?: string): Promise<string> {
  const path = join(root, "apps", "desktop", "deno.json");
  const read = check(DESKTOP_VERSION, JSON.parse(await Deno.readTextFile(path)));
  if (!read.ok) throw new FormatError({ message: "apps/desktop/deno.json has no version" });
  const version = read.value.version;
  compareVersions(version, "0.0.0");
  if (expected !== undefined && expected !== version) {
    throw new ArgumentError({
      message: `the version asked for is ${expected}, but apps/desktop/deno.json has ${version}`,
    });
  }
  return version;
}

/**
 * The checksum file's text, in the form `sha256sum --check` and PowerShell's
 * `Get-FileHash` both read: the hash in lowercase hex, two spaces, the file's name.
 */
export async function checksumText(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex}  ${name}\n`;
}

/**
 * Lists the build folder; a missing folder lists nothing, so each packed file is reported missing.
 */
async function listFolder(folder: string): Promise<FolderEntry[]> {
  const entries: FolderEntry[] = [];
  try {
    for await (const entry of Deno.readDir(folder)) {
      entries.push({ name: entry.name, isFile: entry.isFile });
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return entries;
}

/**
 * Reads every packed file, from the build folder or the repository's root.
 */
async function readEntries(root: string): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  for (const file of PACKAGE_FILES) {
    const folder = file.source === "build" ? join(root, BUILD_FOLDER) : root;
    const where = file.source === "build" ? BUILD_FOLDER : "the repository";
    try {
      entries.push({ name: file.name, content: await Deno.readFile(join(folder, file.name)) });
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      throw new NotFoundError({ message: `${file.name} is missing from ${where}`, cause: error });
    }
  }
  return entries;
}

/**
 * What a package run wrote.
 */
export interface PackageResult {
  /**
   * The zip's path.
   */
  readonly zip: string;
  /**
   * The checksum file's path.
   */
  readonly checksum: string;
  /**
   * The zip's size in bytes.
   */
  readonly size: number;
  /**
   * True when the launcher and the runtime library were signed and verified before packing.
   */
  readonly signed: boolean;
  /**
   * What signed them, in a line safe to print, when they were signed.
   */
  readonly signedBy?: string;
}

/**
 * Packs a built app: checks the build folder holds exactly the packed files, signs the launcher
 * and the runtime library through the plan's provider and verifies them when `signing` is given,
 * then writes the zip and its checksum into `dist`. Nothing is written when any check or the
 * signing fails.
 */
export async function packageWindows(
  root: string,
  expected?: string,
  signing?: SigningPlan,
  tools: SigningTools = MACHINE_TOOLS,
): Promise<PackageResult> {
  // The version names the zip and labels the signing request; a wrong one is refused first.
  const version = await desktopVersion(root, expected);
  const name = packageName(version);
  const problems = buildFolderProblems(await listFolder(join(root, BUILD_FOLDER)));
  if (problems.length > 0) {
    throw new InvalidOperationError({
      message: `the build cannot be packed:\n${problems.join("\n")}`,
    });
  }

  // The dev feedback overlay must never ship (ADR-0562): a build that holds its marker is refused.
  await refuseMarkerInBuild(
    PACKAGE_FILES.filter((file) => file.source === "build").map((file) =>
      join(root, BUILD_FOLDER, file.name)
    ),
  );
  if (signing !== undefined) {
    await signWithPlan(
      signing,
      join(root, BUILD_FOLDER),
      join(root, OUTPUT_FOLDER),
      `Notorious ${version}`,
      tools,
    );
  }
  const archive = await zipArchive(await readEntries(root));
  const zip = join(root, OUTPUT_FOLDER, name);
  const checksum = `${zip}.sha256`;
  await Deno.writeFile(zip, archive);
  await Deno.writeTextFile(checksum, await checksumText(archive, name));
  const result = { zip, checksum, size: archive.length };
  return signing === undefined
    ? { ...result, signed: false }
    : { ...result, signed: true, signedBy: signing.provider.description };
}

/**
 * The options the task takes.
 */
export interface PackageOptions {
  /**
   * The version the zip must carry, from `--version`.
   */
  readonly version?: string;
  /**
   * True with `--skip-build`: pack the build already in `dist/notorious`.
   */
  readonly skipBuild: boolean;
}

/**
 * Reads the task's arguments. Throws on one it does not know, so a typo is not ignored.
 */
export function parseOptions(args: readonly string[]): PackageOptions {
  let version: string | undefined;
  let skipBuild = false;
  for (let i = 0; i < args.length; i++) {
    const argument = args[i];
    if (argument === "--skip-build") {
      skipBuild = true;
    } else if (argument === "--version") {
      version = args[i + 1];
      if (version === undefined) {
        throw new ArgumentError({ message: "--version needs a version, such as 0.7.0" });
      }
      i++;
    } else {
      throw new ArgumentError({
        message: `unknown argument ${
          JSON.stringify(argument)
        }; use --version X.Y.Z or --skip-build`,
      });
    }
  }
  return version === undefined ? { skipBuild } : { version, skipBuild };
}

/**
 * Builds the app from a clean `dist/notorious`, so no file from an earlier build or run is left.
 */
async function build(root: string): Promise<void> {
  await Deno.remove(join(root, BUILD_FOLDER), { recursive: true }).catch((error) => {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  });
  const command = new Deno.Command(Deno.execPath(), {
    args: ["task", "build:windows"],
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  const { code } = await command.output();
  if (code !== 0) {
    throw new IOError({ message: `deno task build:windows failed with exit code ${code}` });
  }
}

if (import.meta.main) {
  try {
    const root = Deno.cwd();
    const options = parseOptions(Deno.args);
    // Refuse a wrong version before spending minutes on a build.
    packageName(await desktopVersion(root, options.version));
    // Read the signing variables and find signtool before the build too, so a half-set provider,
    // two providers or a missing tool is refused up front.
    const signing = readSigningPlan((name) => Deno.env.get(name));
    if (signing !== undefined) await findSigntool(MACHINE_SEARCH, signing.signtool);
    if (!options.skipBuild) await build(root);
    const result = await packageWindows(root, options.version, signing);
    printLine(
      result.signed
        ? `notorious.exe and notorious.dll are signed by ${result.signedBy}, and their signatures verified.`
        : UNSIGNED_PROVIDER_NOTICE,
    );
    printLine(`Packed ${result.zip} (${result.size} bytes) and ${result.checksum}.`);
  } catch (error) {
    printError(`package:windows: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
