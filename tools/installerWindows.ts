/**
 * @module
 * Makes the Windows installer (ADR-0654, docs/features/install-windows.md):
 *
 *     deno task package:windows --version 0.35.3
 *     deno task installer:windows --version 0.35.3
 *
 * takes the build `package:windows` left in `dist/notorious` and writes
 * `dist/notorious-<version>-windows-x64-setup.exe` with a `.sha256` beside it, with Inno Setup.
 * The installer is per person: it needs no administrator rights, installs under
 * `%LOCALAPPDATA%\Programs\Notorious`, adds a Start menu entry (and a desktop shortcut the person
 * may tick), and registers an uninstaller under Apps and features with the app's icon. It carries
 * the same five files as the zip, from the same list (`PACKAGE_FILES`), so the two downloads never
 * differ. The uninstaller removes the program and the page cache the app keeps beside its program
 * (`notorious.exe.WebView2`); vaults and the app's data folder are never touched. Nothing is
 * signed (ADR-0347): SmartScreen asks on the first start, as it does for the zip.
 *
 * The script is generated here, never kept as a file, so the version, the names and the paths
 * cannot drift. Every value that reaches it is checked first: a version is three numbers, and a
 * path holds no quote, brace or control character, which Inno Setup would read as syntax.
 *
 * ```mermaid
 * flowchart LR
 *   Build[dist/notorious from package:windows] --> Check{five files there?}
 *   Check -->|no| Refuse[refuse, nothing written]
 *   Check -->|yes| Script[generated .iss in dist]
 *   Script --> Iscc[ISCC.exe]
 *   Iscc --> Setup[notorious-version-windows-x64-setup.exe] --> Sum[.sha256]
 * ```
 */
import { join } from "@std/path";
import { join as windowsJoin } from "@std/path/windows";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import {
  flagValue,
  type InstallerResult,
  installerVersion,
  runChecked,
  type RunTool,
  runTool,
  writeInstallerChecksum,
} from "./installerCommon.ts";
import { BUILD_FOLDER, desktopVersion, OUTPUT_FOLDER, PACKAGE_FILES } from "./packageWindows.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * The identity Windows keeps the installed app under. It never changes, so a newer setup upgrades
 * the app in place instead of installing a second copy. It is written `{{...}` in the script,
 * since Inno Setup reads a single `{` as the start of a constant.
 */
export const WINDOWS_APP_ID = "7C1E5F52-3B0A-4F6B-9E0D-4A2D8E1B6C93";

/**
 * The project's home, shown under Apps and features as the publisher's, support and updates links.
 */
export const WINDOWS_PROJECT_URL = "https://github.com/LiamRiddell/Notorious";

/**
 * The folder, from the repository's root, that holds the setup's pictures: the clover on the
 * accent color for the finish page and the app icon for the inner pages, as 24-bit bitmaps drawn
 * from `packages/ui/brand`.
 */
export const WIZARD_IMAGE_FOLDER = "apps\\desktop\\windows";

/**
 * The widths of the finish page picture, one for each display scale from 100 to 250 percent.
 * Inno Setup picks the one that fits the scale it runs at.
 */
export const WIZARD_LARGE_WIDTHS: readonly number[] = [164, 246, 328, 410];

/**
 * The widths of the inner pages' corner picture, one for each display scale from 100 to 250 percent.
 */
export const WIZARD_SMALL_WIDTHS: readonly number[] = [55, 83, 110, 138];

/**
 * The comma separated list of one wizard picture's files for the script, such as
 * `C:\repo\apps\desktop\windows\wizard-large-164.bmp,...`. Throws an `ArgumentError` on a root that
 * holds a comma, since Inno Setup reads a comma as the end of one file in the list.
 */
export function wizardImageList(
  root: string,
  kind: "large" | "small",
  widths: readonly number[],
): string {
  if (root.includes(",")) {
    throw new ArgumentError({ message: "the root path is refused: it holds a comma" });
  }
  return widths
    .map((width) => windowsJoin(root, WIZARD_IMAGE_FOLDER, `wizard-${kind}-${width}.bmp`))
    .join(",");
}

/**
 * The setup file's name for a version: `notorious-0.35.3-windows-x64-setup.exe`.
 */
export function windowsSetupName(version: string): string {
  return `notorious-${installerVersion(version)}-windows-x64-setup.exe`;
}

/**
 * The problem with a path that is to appear in the script, or undefined when it is safe: a drive
 * path with backslashes that holds no quote, brace, hash, percent or control character. Inno Setup
 * reads a quote as the end of a value and a brace as a constant, so such a path is refused rather
 * than escaped. A space is fine: every path is quoted.
 */
export function innoPathProblem(path: string): string | undefined {
  if (!/^[A-Za-z]:\\/.test(path)) return "it is not an absolute drive path";
  if (path.length > 240) return "it is longer than 240 characters";
  if ([...path].some((character) => (character.codePointAt(0) ?? 0) < 0x20)) {
    return "it holds a control character";
  }
  if (/["{}#%]/.test(path)) return 'it holds one of " { } # %, which the script cannot carry';
  return undefined;
}

/**
 * What the script is made from.
 */
export interface InnoScriptInput {
  /**
   * The release, three numbers.
   */
  readonly version: string;
  /**
   * The repository's root, an absolute path, where `LICENSE` and the notices are read.
   */
  readonly root: string;
  /**
   * The folder the setup file is written into, an absolute path.
   */
  readonly outputFolder: string;
}

/**
 * The script's `[Setup]` section: the app's identity, where it installs, its icon, links and
 * pictures, and how the setup file is written. The version and paths are already checked.
 */
function setupSection(version: string, input: InnoScriptInput, buildFolder: string): string[] {
  return [
    "[Setup]",
    // Who the app is and where it links: the same id every version, so a new setup upgrades.
    `AppId={{${WINDOWS_APP_ID}}`,
    "AppName=Notorious",
    `AppVersion=${version}`,
    "AppPublisher=Notorious",
    `AppPublisherURL=${WINDOWS_PROJECT_URL}`,
    `AppSupportURL=${WINDOWS_PROJECT_URL}/issues`,
    `AppUpdatesURL=${WINDOWS_PROJECT_URL}/releases`,
    // Installed for this person only, with no prompt for an administrator, on 64-bit Windows.
    "DefaultDirName={autopf}\\Notorious",
    "DisableProgramGroupPage=yes",
    "DisableDirPage=auto",
    "PrivilegesRequired=lowest",
    "ArchitecturesAllowed=x64compatible",
    "ArchitecturesInstallIn64BitMode=x64compatible",
    `SetupIconFile=${windowsJoin(buildFolder, "AppIcon.ico")}`,
    "UninstallDisplayIcon={app}\\notorious.exe",
    "UninstallDisplayName=Notorious",
    // The setup file itself: its name, version details and compression.
    `OutputDir=${input.outputFolder}`,
    `OutputBaseFilename=${windowsSetupName(version).replace(/\.exe$/, "")}`,
    `VersionInfoVersion=${version}.0`,
    "VersionInfoDescription=Notorious setup",
    "Compression=lzma2/max",
    "SolidCompression=yes",
    // The branded wizard pictures, one per display scale, and closing a running app first.
    "WizardStyle=modern",
    `WizardImageFile=${wizardImageList(input.root, "large", WIZARD_LARGE_WIDTHS)}`,
    `WizardSmallImageFile=${wizardImageList(input.root, "small", WIZARD_SMALL_WIDTHS)}`,
    "CloseApplications=yes",
    "RestartApplications=no",
  ];
}

/**
 * The Inno Setup script for a release. Throws an `ArgumentError` on a version that is not three
 * numbers and on a path the script cannot carry, so nothing hostile becomes script text.
 */
export function innoScript(input: InnoScriptInput): string {
  // Check the version and every path first; only then does any text become script.
  const version = installerVersion(input.version);
  const buildFolder = windowsJoin(input.root, BUILD_FOLDER);
  const paths = { root: input.root, outputFolder: input.outputFolder, buildFolder };
  for (const [label, path] of Object.entries(paths)) {
    const problem = innoPathProblem(path);
    if (problem !== undefined) {
      throw new ArgumentError({ message: `the ${label} path is refused: ${problem}` });
    }
  }
  const files = PACKAGE_FILES.map((file) => {
    const source = windowsJoin(file.source === "build" ? buildFolder : input.root, file.name);
    return `Source: "${source}"; DestDir: "{app}"; Flags: ignoreversion`;
  });
  const lines = [
    "; Generated by tools/installerWindows.ts (ADR-0654). Do not edit.",
    ...setupSection(version, input, buildFolder),
    "",
    "[Tasks]",
    'Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked',
    "",
    "[Files]",
    ...files,
    "",
    "[Icons]",
    'Name: "{autoprograms}\\Notorious"; Filename: "{app}\\notorious.exe"',
    'Name: "{autodesktop}\\Notorious"; Filename: "{app}\\notorious.exe"; Tasks: desktopicon',
    "",
    "[Run]",
    'Filename: "{app}\\notorious.exe"; Description: "{cm:LaunchProgram,Notorious}"; Flags: nowait postinstall skipifsilent',
    "",
    "[UninstallDelete]",
    'Type: filesandordirs; Name: "{app}\\notorious.exe.WebView2"',
    "",
  ];
  return lines.join("\r\n");
}

/**
 * Where Inno Setup's compiler may be, in the order it is looked for: the machine-wide install
 * (which the runner has), then the per person one `winget install JRSoftware.InnoSetup` makes.
 */
export function compilerCandidates(environment: (name: string) => string | undefined): string[] {
  const candidates: string[] = [];
  for (
    const [variable, subfolder] of [
      ["ProgramFiles(x86)", "Inno Setup 6"],
      ["ProgramFiles", "Inno Setup 6"],
      ["LOCALAPPDATA", windowsJoin("Programs", "Inno Setup 6")],
    ] as const
  ) {
    const base = environment(variable);
    if (base !== undefined && base !== "") {
      candidates.push(windowsJoin(base, subfolder, "ISCC.exe"));
    }
  }
  // Git Bash, which the workflow runs in, drops `ProgramFiles(x86)` from the environment it
  // passes on, so the runner's own folder is named once more, plainly.
  const runnerDefault = "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe";
  if (!candidates.includes(runnerDefault)) candidates.push(runnerDefault);
  return candidates;
}

/**
 * The arguments the compiler takes: quiet, then the script.
 */
export function compilerArguments(script: string): string[] {
  return ["/Q", script];
}

/**
 * Finds the compiler: the first candidate `exists` answers true for. Throws a `NotFoundError`
 * that says how to install it.
 */
export async function findCompiler(
  candidates: readonly string[],
  exists: (path: string) => Promise<boolean>,
): Promise<string> {
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
  throw new NotFoundError({
    message: "Inno Setup 6 was not found; run: winget install JRSoftware.InnoSetup",
  });
}

/**
 * True when a file is there.
 */
async function fileExists(path: string): Promise<boolean> {
  try {
    return (await Deno.stat(path)).isFile;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

/**
 * Checks the build folder holds each file the installer carries, so a half build or a Linux build
 * left in `dist/notorious` is refused before the compiler runs.
 */
export async function refuseIncompleteBuild(root: string): Promise<void> {
  const missing: string[] = [];
  for (const file of PACKAGE_FILES) {
    const folder = file.source === "build" ? join(root, BUILD_FOLDER) : root;
    if (!(await fileExists(join(folder, file.name)))) missing.push(file.name);
  }
  if (missing.length > 0) {
    throw new InvalidOperationError({
      message: `the Windows build is incomplete (${
        missing.join(", ")
      } missing); run deno task package:windows first`,
    });
  }
}

/**
 * How a run is asked to behave.
 */
export interface WindowsInstallerOptions {
  /**
   * The version the setup must carry; the desktop app's own when left out.
   */
  readonly version?: string;
  /**
   * Starts the compiler; the real one unless a test stands in.
   */
  readonly run?: RunTool;
  /**
   * The compiler's path; looked for on this computer when left out.
   */
  readonly compiler?: string;
}

/**
 * Makes the installer from the build in `dist/notorious` and writes it and its checksum into
 * `dist`. The generated script is removed afterwards, and a setup half written by a failure is
 * removed too.
 */
export async function buildWindowsInstaller(
  root: string,
  options: WindowsInstallerOptions = {},
): Promise<InstallerResult> {
  // Check the version and the build, find the compiler, write the script, run it, sum the setup.
  const version = await desktopVersion(root, options.version);
  const name = windowsSetupName(version);
  await refuseIncompleteBuild(root);
  const outputFolder = join(root, OUTPUT_FOLDER);
  const script = join(outputFolder, "notorious-setup.iss");
  const compiler = options.compiler ?? await findCompiler(
    compilerCandidates((variable) => Deno.env.get(variable)),
    fileExists,
  );
  await Deno.writeTextFile(script, innoScript({ version, root, outputFolder }));
  const setup = join(outputFolder, name);
  try {
    await runChecked(options.run ?? runTool, compiler, compilerArguments(script));
    return await writeInstallerChecksum(setup, name);
  } catch (error) {
    await Deno.remove(setup).catch((left) => {
      if (!(left instanceof Deno.errors.NotFound)) throw left;
    });
    throw error;
  } finally {
    await Deno.remove(script).catch((left) => {
      if (!(left instanceof Deno.errors.NotFound)) throw left;
    });
  }
}

/**
 * Reads the task's arguments: `--version X.Y.Z`. Throws an `ArgumentError` on anything else, so a
 * typo is not ignored.
 */
export function parseWindowsInstallerOptions(
  args: readonly string[],
): { readonly version?: string } {
  if (args.length === 0) return {};
  if (args.length === 2 && args[0] === "--version") return { version: flagValue(args, 0) };
  throw new ArgumentError({
    message: `unknown arguments ${JSON.stringify(args).slice(0, 80)}; use --version X.Y.Z`,
  });
}

if (import.meta.main) {
  try {
    const result = await buildWindowsInstaller(Deno.cwd(), parseWindowsInstallerOptions(Deno.args));
    printLine("The installer is not signed (ADR-0347): SmartScreen asks on the first start.");
    printLine(`Wrote ${result.installer} (${result.size} bytes) and ${result.checksum}.`);
  } catch (error) {
    printError(`installer:windows: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
