/**
 * @module
 * Packs the Linux download (#1578, ADR-0366, docs/features/install-linux.md):
 *
 *     deno task build:linux
 *
 * bundles the page, builds the Linux x64 app into `dist/notorious` through
 * `tools/desktopApp.ts build linux` (cross-built with `--target` when run on Windows), then runs
 * this script, which writes `dist/notorious-<version>-linux-x64.tar.gz` with a `.sha256` file
 * beside it. The archive unpacks into one folder, `notorious/`, holding exactly the files in
 * `LINUX_PACKAGE_FILES`: the launcher that sets the allocator limit (ADR-0662), the program and
 * its runtime library from the build (in `lib`), the menu entry, its installer and the icon from
 * the repository, and `LICENSE` and `THIRD_PARTY_NOTICES.md`, which the AGPL and the fonts'
 * licenses ask every copy to carry. The archive is written by the
 * repository's own tar writer (`tools/tarArchive.ts`), which sets each file's mode itself, so the
 * launcher is executable however the computer that packed it keeps files. The build folder may
 * also hold the two markers and the menu entry `deno desktop` writes; those are passed over, and
 * any other entry is refused, since it may be a file a newer `deno desktop` needs the app to
 * carry. The version is the desktop app's (`apps/desktop/deno.json`); `--version` names the one
 * expected, and a mismatch or `0.0.0` is refused.
 *
 * ```mermaid
 * flowchart LR
 *   Build[dist/notorious from deno desktop] --> Check{only known entries?}
 *   Check -->|no| Refuse[refuse, nothing written]
 *   Check -->|yes| Tar[notorious/ with modes set] --> Gzip[.tar.gz] --> Sum[.sha256 beside it]
 * ```
 */
import { refuseMarkerInBuild } from "./devFeedback/exclusion.ts";
import { join } from "@std/path";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { compareVersions } from "./release.ts";
import { BUILD_FOLDER, BUILD_MARKERS, checksumText, desktopVersion } from "./packageWindows.ts";
import type { FolderEntry, PackageSource } from "./packageWindows.ts";
import { type TarEntry, writeTarGz } from "./tarArchive.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * One file the Linux download holds.
 */
export interface LinuxPackageFile {
  /**
   * The file's name inside the archive's `notorious/` folder.
   */
  readonly name: string;
  /**
   * Where it is read from: the build folder, or the repository's root.
   */
  readonly source: PackageSource;
  /**
   * Its path under the source, when it differs from its name.
   */
  readonly from?: string;
  /**
   * Its mode in the archive: 0o755 for a program, 0o644 for the rest.
   */
  readonly mode: number;
}

/**
 * The folder the archive unpacks into.
 */
export const LINUX_PACKAGE_FOLDER = "notorious";

/**
 * Every file the Linux download holds, in the order the archive lists them, and nothing else.
 */
export const LINUX_PACKAGE_FILES: readonly LinuxPackageFile[] = [
  // The launcher is what a person runs; it sets the allocator limit, then starts the program in
  // `lib` (ADR-0662, tools/linuxLauncher.ts).
  { name: "notorious", source: "repository", from: "apps/desktop/linux/notorious", mode: 0o755 },
  { name: "lib/notorious", source: "build", from: "notorious", mode: 0o755 },
  { name: "lib/notorious.so", source: "build", from: "notorious.so", mode: 0o755 },
  {
    name: "notorious.desktop",
    source: "repository",
    from: "apps/desktop/linux/notorious.desktop",
    mode: 0o644,
  },
  { name: "install.sh", source: "repository", from: "apps/desktop/linux/install.sh", mode: 0o755 },
  {
    name: "notorious.png",
    source: "repository",
    from: "packages/ui/brand/png/app-icon/win-256.png",
    mode: 0o644,
  },
  { name: "LICENSE", source: "repository", mode: 0o644 },
  { name: "THIRD_PARTY_NOTICES.md", source: "repository", mode: 0o644 },
];

/**
 * The menu entry `deno desktop` writes beside a Linux build. The download carries its own
 * (`apps/desktop/linux/notorious.desktop`), which names the icon it ships and the installer
 * rewrites to the folder's path, so this one is passed over.
 */
export const DENO_DESKTOP_ENTRY = "com.deno.desktop.notorious.desktop";

/**
 * The archive's file name for a version: `notorious-0.15.0-linux-x64.tar.gz`. Throws on a
 * malformed version and on `0.0.0`, which names no release.
 */
export function linuxPackageName(version: string): string {
  if (compareVersions(version, "0.0.0") === 0) {
    throw new InvalidOperationError({
      message: "the version is 0.0.0, which names no release; cut a release first",
    });
  }
  return `notorious-${version}-linux-x64.tar.gz`;
}

/**
 * The problems with a Linux build folder's entries: a packed file that is missing or is not a
 * file, or an entry that is neither packed, a `deno desktop` marker nor its menu entry (a Windows
 * build left in the folder is one). None means the archive can be made.
 */
export function linuxBuildFolderProblems(entries: readonly FolderEntry[]): string[] {
  const problems: string[] = [];
  const expected = LINUX_PACKAGE_FILES.filter((file) => file.source === "build").map((file) =>
    file.from ?? file.name
  );
  for (const name of expected) {
    const entry = entries.find((candidate) => candidate.name === name);
    if (entry === undefined) problems.push(`${name} is missing from ${BUILD_FOLDER}`);
    else if (!entry.isFile) problems.push(`${name} in ${BUILD_FOLDER} is not a file`);
  }
  for (const entry of entries) {
    if (expected.includes(entry.name) || BUILD_MARKERS.includes(entry.name)) continue;
    if (entry.name === DENO_DESKTOP_ENTRY && entry.isFile) continue;
    problems.push(
      `${entry.name} in ${BUILD_FOLDER} is not in LINUX_PACKAGE_FILES; add it there or remove it`,
    );
  }
  return problems;
}

/**
 * Lists a folder; a missing folder lists nothing, so each packed file is reported missing.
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
 * The archive's entries: the folder, then each packed file, read a chunk at a time when written.
 * A file missing from its source is refused with a `NotFoundError` naming it.
 */
export async function linuxEntries(root: string): Promise<TarEntry[]> {
  // The folder and its `lib` come first, since the program and its library are packed inside it.
  const entries: TarEntry[] = [
    { kind: "folder", name: LINUX_PACKAGE_FOLDER, mode: 0o755 },
    { kind: "folder", name: `${LINUX_PACKAGE_FOLDER}/lib`, mode: 0o755 },
  ];
  for (const file of LINUX_PACKAGE_FILES) {
    const folder = file.source === "build" ? join(root, BUILD_FOLDER) : root;
    const path = join(folder, file.from ?? file.name);
    // A file's size is read now, so a missing one is refused before any byte is written.
    let size: number;
    try {
      size = (await Deno.stat(path)).size;
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      const where = file.source === "build" ? BUILD_FOLDER : "the repository";
      throw new NotFoundError({ message: `${file.from ?? file.name} is missing from ${where}` });
    }
    entries.push({
      kind: "file",
      name: `${LINUX_PACKAGE_FOLDER}/${file.name}`,
      mode: file.mode,
      size,
      open: async () => (await Deno.open(path, { read: true })).readable,
    });
  }
  return entries;
}

/**
 * What a package run wrote.
 */
export interface LinuxPackageResult {
  /**
   * The archive's path.
   */
  readonly archive: string;
  /**
   * The checksum file's path.
   */
  readonly checksum: string;
  /**
   * The archive's size in bytes.
   */
  readonly size: number;
}

/**
 * Packs a built Linux app: checks the build folder holds exactly the known entries, then writes
 * the archive and its checksum into `dist`. Nothing is left behind when a check fails, and an
 * archive half written by a failure is removed.
 */
export async function packageLinux(root: string, expected?: string): Promise<LinuxPackageResult> {
  const name = linuxPackageName(await desktopVersion(root, expected));
  const problems = linuxBuildFolderProblems(await listFolder(join(root, BUILD_FOLDER)));
  if (problems.length > 0) {
    throw new InvalidOperationError({
      message: `the build cannot be packed:\n${problems.join("\n")}`,
    });
  }
  // The dev feedback overlay must never ship (ADR-0562): a build that holds its marker is refused.
  await refuseMarkerInBuild(
    LINUX_PACKAGE_FILES.filter((file) => file.source === "build").map((file) =>
      join(root, BUILD_FOLDER, file.from ?? file.name)
    ),
  );
  const entries = await linuxEntries(root);
  const archive = join(root, "dist", name);
  const checksum = `${archive}.sha256`;
  const file = await Deno.open(archive, { write: true, create: true, truncate: true });
  try {
    await writeTarGz(entries, file.writable);
  } catch (error) {
    await Deno.remove(archive).catch((left) => {
      if (!(left instanceof Deno.errors.NotFound)) throw left;
    });
    throw error;
  }
  const bytes = await Deno.readFile(archive);
  await Deno.writeTextFile(checksum, await checksumText(bytes, name));
  return { archive, checksum, size: bytes.length };
}

/**
 * Reads the script's arguments: nothing, or `--version X.Y.Z`. Throws on anything else, so a
 * typo is not ignored.
 */
export function parseLinuxOptions(args: readonly string[]): { readonly version?: string } {
  if (args.length === 0) return {};
  const version = args[1];
  if (args.length === 2 && args[0] === "--version" && version !== undefined) return { version };
  throw new ArgumentError({
    message: `unknown arguments ${JSON.stringify(args).slice(0, 80)}; use --version X.Y.Z`,
  });
}

if (import.meta.main) {
  try {
    const options = parseLinuxOptions(Deno.args);
    const result = await packageLinux(Deno.cwd(), options.version);
    printLine(`Packed ${result.archive} (${result.size} bytes) and ${result.checksum}.`);
  } catch (error) {
    printError(`build:linux: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
