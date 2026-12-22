/**
 * @module
 * Makes the Linux installers (ADR-0654, docs/features/install-linux.md):
 *
 *     deno task package:linux --version 0.35.3
 *     deno task installer:linux --version 0.35.3 --appimagetool /path/to/appimagetool
 *
 * take the build `package:linux` left in `dist/notorious` and write, with a `.sha256` beside each:
 *
 * - `dist/notorious-<version>-linux-x64.deb`, made by `dpkg-deb`: the program and its runtime
 *   library under `/opt/notorious`, a launcher `/usr/bin/notorious`, the menu entry, the icon, and the
 *   license and notices under `/usr/share/doc/notorious`. It depends on GTK 3 and WebKitGTK 4.1, and
 *   on the C library 2.34 and the C++ library of GCC 12 (Ubuntu 22.04, Debian 12), which the program
 *   is built against.
 * - `dist/notorious-<version>-linux-x64.AppImage`, made by `appimagetool`, a single file that
 *   runs where it is saved. The tool is pinned by version and checksum (`APPIMAGETOOL_VERSION`,
 *   `APPIMAGETOOL_SHA256`), and its file is checked against that checksum before it is run.
 *
 * Both are made from one list of files, staged with the modes set (the program 0755, the rest
 * 0644) since a file made on Windows has none, so they run only on Linux, where the release
 * workflow runs them. The menu entry is the repository's own `apps/desktop/linux/notorious.desktop`,
 * checked here before it is packed. Nothing is signed (ADR-0347).
 *
 * ```mermaid
 * flowchart LR
 *   Build[dist/notorious from package:linux] --> Check{program and library there?}
 *   Check -->|no| Refuse[refuse, nothing written]
 *   Check -->|yes| Plans[two staging plans]
 *   Plans --> Deb[dpkg-deb: .deb] --> Sum1[.sha256]
 *   Plans --> Dir[AppDir] --> Tool[appimagetool, pinned and checked] --> Sum2[.AppImage and .sha256]
 * ```
 */
import { join } from "@std/path";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import {
  flagValue,
  type InstallerResult,
  installerVersion,
  type LinkMaker,
  runChecked,
  type RunTool,
  runTool,
  type StagedEntry,
  writeInstallerChecksum,
  writeStagingTree,
} from "./installerCommon.ts";
import { BUILD_FOLDER, checksumText, desktopVersion, OUTPUT_FOLDER } from "./packageWindows.ts";
import { LINUX_PACKAGE_FILES } from "./packageLinux.ts";
import { appRunScript, debLauncherScript } from "./linuxLauncher.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * The `appimagetool` release the AppImage is made with.
 */
export const APPIMAGETOOL_VERSION = "1.9.1";

/**
 * The SHA-256 of that release's `appimagetool-x86_64.AppImage`, as GitHub lists it for the asset.
 * A file that differs is refused, so a changed download cannot make the release.
 */
export const APPIMAGETOOL_SHA256 =
  "ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0";

/**
 * Where that file is downloaded from.
 */
export const APPIMAGETOOL_URL =
  `https://github.com/AppImage/appimagetool/releases/download/${APPIMAGETOOL_VERSION}/appimagetool-x86_64.AppImage`;

/**
 * The package name the system knows the app by.
 */
export const DEBIAN_PACKAGE = "notorious";

/**
 * The folder the `.deb` installs the program into.
 */
export const DEBIAN_INSTALL_FOLDER = "opt/notorious";

/**
 * The `.deb`'s file name: `notorious-0.35.3-linux-x64.deb`.
 */
export function debName(version: string): string {
  return `notorious-${installerVersion(version)}-linux-x64.deb`;
}

/**
 * The AppImage's file name: `notorious-0.35.3-linux-x64.AppImage`.
 */
export function appImageName(version: string): string {
  return `notorious-${installerVersion(version)}-linux-x64.AppImage`;
}

/**
 * The problems with a menu entry, as text: a missing key the desktop needs, an `Exec` that is not
 * a bare program name, an `Icon` that is not a name, categories without their closing semicolon,
 * or a carriage return. None means it can be packed.
 */
export function desktopEntryProblems(entry: string): string[] {
  const problems: string[] = [];
  const values = new Map<string, string>();
  for (const line of entry.split("\n")) {
    const match = /^([A-Za-z-]+)=(.*)$/.exec(line);
    if (match !== null && !values.has(match[1] ?? "")) values.set(match[1] ?? "", match[2] ?? "");
  }
  for (const key of ["Type", "Name", "Exec", "Icon", "Categories"]) {
    if (!values.has(key)) problems.push(`the entry has no ${key}`);
  }
  if (!/^[a-z][a-z0-9-]*$/.test(values.get("Exec") ?? "")) {
    problems.push("Exec is not a bare program name");
  }
  if (!/^[a-z][a-z0-9-]*$/.test(values.get("Icon") ?? "")) {
    problems.push("Icon is not a plain name");
  }
  const categories = values.get("Categories");
  if (categories !== undefined && !categories.endsWith(";")) {
    problems.push("Categories does not end with a semicolon");
  }
  if (entry.includes("\r")) problems.push("the entry holds a carriage return");
  return problems;
}

/**
 * The `.deb`'s control file. `installedSize` is in kibibytes. The version is checked, so no line
 * of the file can be started by it. Dependencies name GTK 3 and WebKitGTK 4.1, under the names
 * Debian and Ubuntu use before and after the 64-bit time change (`t64`), and the two libraries whose
 * versions the program needs: `GLIBC_2.34` and `GLIBCXX_3.4.30` (found with `objdump -T`).
 */
export function debControl(version: string, installedSize: number): string {
  if (!Number.isInteger(installedSize) || installedSize < 1 || installedSize > 10_000_000) {
    throw new ArgumentError({ message: "the installed size is not a count of kibibytes" });
  }
  return [
    `Package: ${DEBIAN_PACKAGE}`,
    `Version: ${installerVersion(version)}`,
    "Architecture: amd64",
    "Maintainer: Notorious <noreply@users.noreply.github.com>",
    `Installed-Size: ${installedSize}`,
    "Depends: libgtk-3-0t64 | libgtk-3-0, libwebkit2gtk-4.1-0, libc6 (>= 2.34), libstdc++6 (>= 12)",
    "Recommends: libsecret-tools",
    "Section: graphics",
    "Priority: optional",
    "Homepage: https://github.com/LiamRiddell/Notorious",
    "Description: Local-first infinite canvas where people and agents work on one board",
    " Notorious keeps every board in a folder you own and lets you and an AI agent",
    " change the same board through the same commands.",
    "",
  ].join("\n");
}

/**
 * What the staging plans are made from: absolute paths to the build, the repository and the
 * generated control file's size.
 */
export interface LinuxStagingInput {
  /**
   * The release, three numbers.
   */
  readonly version: string;
  /**
   * The repository's root, an absolute path.
   */
  readonly root: string;
  /**
   * The size of the installed files in kibibytes, for the control file.
   */
  readonly installedSize: number;
}

const PROGRAM_MODE = 0o755;
const FILE_MODE = 0o644;

/**
 * One file of the build or the repository, by the name `LINUX_PACKAGE_FILES` gives it.
 */
function packedSource(input: LinuxStagingInput, name: string): string {
  const file = LINUX_PACKAGE_FILES.find((candidate) => candidate.name === name);
  if (file === undefined) throw new NotFoundError({ message: `${name} is not a packed file` });
  const folder = file.source === "build" ? join(input.root, BUILD_FOLDER) : input.root;
  return join(folder, file.from ?? file.name);
}

/**
 * The folders the `.deb` holds, each listed after its parent.
 */
const DEBIAN_FOLDERS: readonly string[] = [
  "DEBIAN",
  "opt",
  DEBIAN_INSTALL_FOLDER,
  "usr",
  "usr/bin",
  "usr/share",
  "usr/share/applications",
  "usr/share/doc",
  `usr/share/doc/${DEBIAN_PACKAGE}`,
  "usr/share/icons",
  "usr/share/icons/hicolor",
  "usr/share/icons/hicolor/256x256",
  "usr/share/icons/hicolor/256x256/apps",
];

/**
 * The staging plan for the `.deb`: the program under `/opt/notorious` with a launcher in
 * `/usr/bin` that sets the allocator limit, the menu entry and the icon, the license and notices
 * as the package's copyright files, and the control file. Its folders come before what they hold.
 */
export function debStagingPlan(input: LinuxStagingInput): StagedEntry[] {
  // The folders first, then the program, the launcher, the menu entry, the icon and the notices.
  const source = (name: string) => packedSource(input, name);
  return [
    ...DEBIAN_FOLDERS.map((path): StagedEntry => ({ kind: "directory", path, mode: 0o755 })),
    {
      kind: "text",
      path: "DEBIAN/control",
      mode: FILE_MODE,
      text: debControl(input.version, input.installedSize),
    },
    {
      kind: "file",
      path: `${DEBIAN_INSTALL_FOLDER}/notorious`,
      mode: PROGRAM_MODE,
      source: source("lib/notorious"),
    },
    {
      kind: "file",
      path: `${DEBIAN_INSTALL_FOLDER}/notorious.so`,
      mode: PROGRAM_MODE,
      source: source("lib/notorious.so"),
    },
    // A launcher, not a link: it sets the allocator limit before the program starts (ADR-0662).
    { kind: "text", path: "usr/bin/notorious", mode: PROGRAM_MODE, text: debLauncherScript() },
    {
      kind: "file",
      path: "usr/share/applications/notorious.desktop",
      mode: FILE_MODE,
      source: source("notorious.desktop"),
    },
    {
      kind: "file",
      path: "usr/share/icons/hicolor/256x256/apps/notorious.png",
      mode: FILE_MODE,
      source: source("notorious.png"),
    },
    {
      kind: "file",
      path: `usr/share/doc/${DEBIAN_PACKAGE}/copyright`,
      mode: FILE_MODE,
      source: source("LICENSE"),
    },
    {
      kind: "file",
      path: `usr/share/doc/${DEBIAN_PACKAGE}/THIRD_PARTY_NOTICES.md`,
      mode: FILE_MODE,
      source: source("THIRD_PARTY_NOTICES.md"),
    },
  ];
}

/**
 * The staging plan for the AppImage's `AppDir`: the launcher, the menu entry and the icon at its
 * top (which `appimagetool` reads), and the program, its library, the license and the notices
 * under `usr/lib/notorious`.
 */
export function appDirectoryStagingPlan(input: LinuxStagingInput): StagedEntry[] {
  // The launcher, the entry and the icon sit at the top, where appimagetool reads them.
  const source = (name: string) => packedSource(input, name);
  const inside = "usr/lib/notorious";
  return [
    { kind: "directory", path: "usr", mode: 0o755 },
    { kind: "directory", path: "usr/lib", mode: 0o755 },
    { kind: "directory", path: inside, mode: 0o755 },
    { kind: "text", path: "AppRun", mode: PROGRAM_MODE, text: appRunScript() },
    {
      kind: "file",
      path: "notorious.desktop",
      mode: FILE_MODE,
      source: source("notorious.desktop"),
    },
    { kind: "file", path: "notorious.png", mode: FILE_MODE, source: source("notorious.png") },
    { kind: "symlink", path: ".DirIcon", target: "notorious.png" },
    {
      kind: "file",
      path: `${inside}/notorious`,
      mode: PROGRAM_MODE,
      source: source("lib/notorious"),
    },
    {
      kind: "file",
      path: `${inside}/notorious.so`,
      mode: PROGRAM_MODE,
      source: source("lib/notorious.so"),
    },
    { kind: "file", path: `${inside}/LICENSE`, mode: FILE_MODE, source: source("LICENSE") },
    {
      kind: "file",
      path: `${inside}/THIRD_PARTY_NOTICES.md`,
      mode: FILE_MODE,
      source: source("THIRD_PARTY_NOTICES.md"),
    },
  ];
}

/**
 * The arguments `dpkg-deb` takes to pack a staged tree: owner and group root whoever packs it,
 * xz compression every Debian and Ubuntu reads.
 */
export function dpkgArguments(staging: string, output: string): string[] {
  return ["--root-owner-group", "-Zxz", "--build", staging, output];
}

/**
 * The arguments `appimagetool` takes: run without FUSE, which a runner may lack, skip the
 * AppStream check, then the `AppDir` and the file to write.
 */
export function appImageToolArguments(appDirectory: string, output: string): string[] {
  return ["--appimage-extract-and-run", "--no-appstream", appDirectory, output];
}

/**
 * Checks `appimagetool`'s file against the pinned checksum. Throws a `NotFoundError` when the file
 * is missing and an `InvalidOperationError` when it is not the pinned release.
 */
export async function checkAppImageTool(path: string): Promise<void> {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await Deno.readFile(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    throw new NotFoundError({
      message: `appimagetool is missing; download ${APPIMAGETOOL_URL}`,
      cause: error,
    });
  }
  const found = (await checksumText(bytes, "x")).split(" ")[0];
  if (found !== APPIMAGETOOL_SHA256) {
    throw new InvalidOperationError({
      message: `the appimagetool file is not release ${APPIMAGETOOL_VERSION} (checksum differs)`,
    });
  }
}

/**
 * The total size of the files a plan stages, in kibibytes rounded up, for `Installed-Size`.
 */
export async function installedSizeKibibytes(plan: readonly StagedEntry[]): Promise<number> {
  let bytes = 0;
  for (const entry of plan) {
    if (entry.kind === "file") bytes += (await Deno.stat(entry.source)).size;
  }
  return Math.max(1, Math.ceil(bytes / 1024));
}

/**
 * How a run is asked to behave.
 */
export interface LinuxInstallerOptions {
  /**
   * The version the installers must carry; the desktop app's own when left out.
   */
  readonly version?: string;
  /**
   * The path of the pinned `appimagetool` file; the AppImage is skipped when left out.
   */
  readonly appImageTool?: string;
  /**
   * Starts `dpkg-deb` and `appimagetool`; the real ones unless a test stands in.
   */
  readonly run?: RunTool;
  /**
   * Makes a symbolic link; `Deno.symlink` unless a test stands in, since Windows makes none.
   */
  readonly link?: LinkMaker;
}

/**
 * Checks the build folder holds the program and its library.
 */
async function refuseIncompleteBuild(root: string): Promise<void> {
  for (const name of ["notorious", "notorious.so"]) {
    try {
      if ((await Deno.stat(join(root, BUILD_FOLDER, name))).isFile) continue;
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    throw new InvalidOperationError({
      message: `${name} is missing from ${BUILD_FOLDER}; run deno task package:linux first`,
    });
  }
}

/**
 * Removes a file a failed run may have half written.
 */
async function removeQuietly(path: string, recursive = false): Promise<void> {
  await Deno.remove(path, { recursive }).catch((error) => {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  });
}

/**
 * Makes the `.deb` and, when the tool's path is given, the AppImage from the build in
 * `dist/notorious`. Throws an `InvalidOperationError` off Linux, where the files get no modes.
 * Staging folders are removed afterwards, and a file half written by a failure is removed too.
 */
export async function buildLinuxInstallers(
  root: string,
  options: LinuxInstallerOptions = {},
): Promise<InstallerResult[]> {
  // Every check that can refuse runs before anything is staged or written.
  if (options.run === undefined && Deno.build.os !== "linux") {
    throw new InvalidOperationError({
      message:
        "the Linux installers are made on Linux, where files get their modes; run this there",
    });
  }
  const run = options.run ?? runTool;
  const version = await desktopVersion(root, options.version);
  await refuseIncompleteBuild(root);
  const entry = await Deno.readTextFile(
    join(root, "apps", "desktop", "linux", "notorious.desktop"),
  );
  const problems = desktopEntryProblems(entry);
  if (problems.length > 0) {
    throw new InvalidOperationError({
      message: `the menu entry is refused:\n${problems.join("\n")}`,
    });
  }
  if (options.appImageTool !== undefined) await checkAppImageTool(options.appImageTool);
  const results = [await buildDeb(root, version, run, options.link)];
  if (options.appImageTool !== undefined) {
    results.push(await buildAppImage(root, version, options.appImageTool, run, options.link));
  }
  return results;
}

/**
 * Stages and packs the `.deb`.
 */
async function buildDeb(
  root: string,
  version: string,
  run: RunTool,
  link?: LinkMaker,
): Promise<InstallerResult> {
  const name = debName(version);
  const staging = join(root, OUTPUT_FOLDER, "deb-staging");
  const output = join(root, OUTPUT_FOLDER, name);
  const input = { version, root, installedSize: 1 };
  const installedSize = await installedSizeKibibytes(debStagingPlan(input));
  try {
    await writeStagingTree(staging, debStagingPlan({ ...input, installedSize }), link);
    await removeQuietly(output);
    await runChecked(run, "dpkg-deb", dpkgArguments(staging, output));
    await runChecked(run, "dpkg-deb", ["--info", output]);
    return await writeInstallerChecksum(output, name);
  } catch (error) {
    await removeQuietly(output);
    throw error;
  } finally {
    await removeQuietly(staging, true);
  }
}

/**
 * Stages the `AppDir` and packs the AppImage with the pinned tool.
 */
async function buildAppImage(
  root: string,
  version: string,
  tool: string,
  run: RunTool,
  link?: LinkMaker,
): Promise<InstallerResult> {
  const name = appImageName(version);
  const appDirectory = join(root, OUTPUT_FOLDER, "AppDir");
  const output = join(root, OUTPUT_FOLDER, name);
  try {
    await writeStagingTree(
      appDirectory,
      appDirectoryStagingPlan({ version, root, installedSize: 1 }),
      link,
    );
    await removeQuietly(output);
    await runChecked(run, tool, appImageToolArguments(appDirectory, output), { ARCH: "x86_64" });
    if (Deno.build.os !== "windows") await Deno.chmod(output, PROGRAM_MODE);
    return await writeInstallerChecksum(output, name);
  } catch (error) {
    await removeQuietly(output);
    throw error;
  } finally {
    await removeQuietly(appDirectory, true);
  }
}

/**
 * Reads the task's arguments: `--version X.Y.Z` and `--appimagetool <path>`, in any order. Throws
 * an `ArgumentError` on anything else, so a typo is not ignored.
 */
export function parseLinuxInstallerOptions(
  args: readonly string[],
): { readonly version?: string; readonly appImageTool?: string } {
  let version: string | undefined;
  let appImageTool: string | undefined;
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = flagValue(args, index);
    if (flag === "--version") version = value;
    else if (flag === "--appimagetool") appImageTool = value;
    else {
      throw new ArgumentError({
        message: `unknown argument ${
          JSON.stringify(flag).slice(0, 60)
        }; use --version X.Y.Z and --appimagetool <path>`,
      });
    }
  }
  return {
    ...(version === undefined ? {} : { version }),
    ...(appImageTool === undefined ? {} : { appImageTool }),
  };
}

if (import.meta.main) {
  try {
    for (
      const result of await buildLinuxInstallers(Deno.cwd(), parseLinuxInstallerOptions(Deno.args))
    ) {
      printLine(`Wrote ${result.installer} (${result.size} bytes) and ${result.checksum}.`);
    }
  } catch (error) {
    printError(`installer:linux: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
