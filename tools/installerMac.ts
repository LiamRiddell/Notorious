/**
 * @module
 * Makes the macOS disk image (ADR-0654, docs/features/install-macos.md):
 *
 *     deno task package:mac --version 0.35.3 --arch arm64
 *     deno task installer:mac --version 0.35.3 --arch arm64
 *
 * takes the bundle `package:mac` left in `dist/notorious.app` (version stamped and, on a Mac,
 * signed ad hoc) and writes `dist/notorious-<version>-macos-<arch>.dmg` with a `.sha256` beside
 * it. The image opens to `notorious.app`, a link to `/Applications` to drag it onto, and the
 * license and notices the AGPL and the fonts' licenses ask every copy to carry. It is made with
 * `hdiutil`, so it runs only on a Mac; the release workflow runs it on a macOS runner. The app
 * inside is copied with `ditto`, which keeps the modes, the symbolic links and the signature the
 * bundle carries. Nothing is signed with an identity (ADR-0347): Gatekeeper asks on the first
 * start, as it does for the zip.
 *
 * ```mermaid
 * flowchart LR
 *   App[dist/notorious.app, version stamped] --> Check{plist version is the release?}
 *   Check -->|no| Refuse[refuse, nothing written]
 *   Check -->|yes| Stage[staging: app, Applications link, notices]
 *   Stage --> Create[hdiutil create, compressed]
 *   Create --> Verify[hdiutil verify] --> Sum[.dmg and .sha256]
 * ```
 */
import { join } from "@std/path";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { type MacArchitecture, MACOS_ARCHITECTURES } from "./desktopApp.ts";
import {
  flagValue,
  type InstallerResult,
  installerVersion,
  runChecked,
  type RunTool,
  runTool,
  writeInstallerChecksum,
} from "./installerCommon.ts";
import { MAC_APP_NAME, MAC_BUILD_FOLDER, MAC_REPOSITORY_FILES } from "./packageMac.ts";
import { desktopVersion, OUTPUT_FOLDER } from "./packageWindows.ts";
import { printError, printLine } from "./terminal.ts";

/**
 * The disk image's file name: `notorious-0.35.3-macos-arm64.dmg`. Throws on a malformed version,
 * on `0.0.0` and on an architecture that is neither `arm64` nor `x64`.
 */
export function macDiskImageName(version: string, architecture: string): string {
  if (!MACOS_ARCHITECTURES.some((known) => known === architecture)) {
    throw new ArgumentError({ message: "the architecture is neither arm64 nor x64" });
  }
  return `notorious-${installerVersion(version)}-macos-${architecture}.dmg`;
}

/**
 * The name the mounted image shows in Finder: `Notorious 0.35.3`.
 */
export function macVolumeName(version: string): string {
  return `Notorious ${installerVersion(version)}`;
}

/**
 * The name of the link the image holds beside the app, which the person drags the app onto.
 */
export const MAC_APPLICATIONS_LINK = "Applications";

/**
 * The arguments `hdiutil` takes to make a compressed read-only image of a folder. The volume name
 * and the paths are single arguments, never joined into a command line, so a space or a quote in
 * one cannot split it.
 */
export function hdiutilCreateArguments(
  volumeName: string,
  stagingFolder: string,
  output: string,
): string[] {
  return [
    "create",
    "-volname",
    volumeName,
    "-srcfolder",
    stagingFolder,
    "-fs",
    "HFS+",
    "-format",
    "UDZO",
    "-ov",
    output,
  ];
}

/**
 * The arguments `hdiutil` takes to check an image's own checksums.
 */
export function hdiutilVerifyArguments(image: string): string[] {
  return ["verify", image];
}

/**
 * The arguments `ditto` takes to copy the bundle with its modes, links and signature.
 */
export function dittoArguments(bundle: string, destination: string): string[] {
  return [bundle, destination];
}

/**
 * The version a bundle's `Info.plist` carries as `CFBundleShortVersionString`, or undefined when
 * it has none.
 */
export function plistShortVersion(plist: string): string | undefined {
  return /<key>CFBundleShortVersionString<\/key>\s*<string>([^<>]*)<\/string>/.exec(plist)?.[1];
}

/**
 * How a run is asked to behave.
 */
export interface MacInstallerOptions {
  /**
   * The version the image must carry; the desktop app's own when left out.
   */
  readonly version?: string;
  /**
   * The processor kind the bundle was built for, which names the image.
   */
  readonly architecture: MacArchitecture;
  /**
   * Starts `ditto` and `hdiutil`; the real ones unless a test stands in.
   */
  readonly run?: RunTool;
}

/**
 * Checks the bundle in `dist` is the one for this release, so an image is never named for a
 * version its app does not carry. Throws a `NotFoundError` when there is no bundle and an
 * `InvalidOperationError` when its version differs.
 */
export async function refuseWrongBundle(bundle: string, version: string): Promise<void> {
  let plist: string;
  try {
    plist = await Deno.readTextFile(join(bundle, "Contents", "Info.plist"));
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    throw new NotFoundError({
      message: "dist/notorious.app is missing; run deno task package:mac first",
      cause: error,
    });
  }
  if (plistShortVersion(plist) !== version) {
    throw new InvalidOperationError({
      message: `the bundle's version is not ${version}; run deno task package:mac again`,
    });
  }
}

/**
 * Makes the image from the bundle in `dist/notorious.app` and writes it and its checksum into
 * `dist`. Throws an `InvalidOperationError` off a Mac, where `hdiutil` does not exist. The staging
 * folder is removed afterwards, and an image half written by a failure is removed too.
 */
export async function buildMacInstaller(
  root: string,
  options: MacInstallerOptions,
): Promise<InstallerResult> {
  // Refuse off a Mac and refuse a wrong bundle first; then stage, make, verify and sum.
  if (options.run === undefined && Deno.build.os !== "darwin") {
    throw new InvalidOperationError({
      message: "a disk image is made only on a Mac, by hdiutil; run this on macOS",
    });
  }
  const run = options.run ?? runTool;
  const version = await desktopVersion(root, options.version);
  const name = macDiskImageName(version, options.architecture);
  const bundle = join(root, MAC_BUILD_FOLDER);
  await refuseWrongBundle(bundle, version);
  const staging = join(root, OUTPUT_FOLDER, `dmg-staging-${options.architecture}`);
  const image = join(root, OUTPUT_FOLDER, name);
  await Deno.remove(staging, { recursive: true }).catch((error) => {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  });
  await Deno.mkdir(staging, { recursive: true });
  try {
    await runChecked(run, "ditto", dittoArguments(bundle, join(staging, MAC_APP_NAME)));
    await runChecked(run, "ln", ["-s", "/Applications", join(staging, MAC_APPLICATIONS_LINK)]);
    for (const file of MAC_REPOSITORY_FILES) {
      await Deno.copyFile(join(root, file), join(staging, file));
    }
    await Deno.remove(image).catch((error) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
    await runChecked(
      run,
      "hdiutil",
      hdiutilCreateArguments(macVolumeName(version), staging, image),
    );
    await runChecked(run, "hdiutil", hdiutilVerifyArguments(image));
    return await writeInstallerChecksum(image, name);
  } catch (error) {
    await Deno.remove(image).catch((left) => {
      if (!(left instanceof Deno.errors.NotFound)) throw left;
    });
    throw error;
  } finally {
    await Deno.remove(staging, { recursive: true }).catch((left) => {
      if (!(left instanceof Deno.errors.NotFound)) throw left;
    });
  }
}

/**
 * Reads the task's arguments: `--version X.Y.Z` and `--arch arm64|x64`, in any order. Throws an
 * `ArgumentError` on anything else, so a typo is not ignored.
 */
export function parseMacInstallerOptions(
  args: readonly string[],
): { readonly version?: string; readonly architecture: MacArchitecture } {
  let version: string | undefined;
  let architecture: MacArchitecture = "arm64";
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = flagValue(args, index);
    if (flag === "--version") {
      version = value;
    } else if (flag === "--arch" && (value === "arm64" || value === "x64")) {
      architecture = value;
    } else {
      throw new ArgumentError({
        message: `unknown argument ${
          JSON.stringify(flag).slice(0, 60)
        }; use --version X.Y.Z and --arch arm64|x64`,
      });
    }
  }
  return version === undefined ? { architecture } : { version, architecture };
}

if (import.meta.main) {
  try {
    const result = await buildMacInstaller(Deno.cwd(), parseMacInstallerOptions(Deno.args));
    printLine("The disk image is not signed with an identity (ADR-0347): Gatekeeper asks first.");
    printLine(`Wrote ${result.installer} (${result.size} bytes) and ${result.checksum}.`);
  } catch (error) {
    printError(`installer:mac: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
