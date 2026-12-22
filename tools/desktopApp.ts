/**
 * @module
 * The one place that says how `deno desktop` runs or builds the app (#1204). `deno task dev:app`,
 * `deno task build:windows`, `deno task build:linux`, `deno task build:desktop` and the Desktop
 * workflow on every platform all come here, so the files the app carries and the permissions it
 * holds cannot drift between them. A Linux build asked for on Windows is cross-built with
 * `--target` (#1578, ADR-0366), and `tools/packageLinux.ts` packs it. A macOS build always names
 * its architecture's target (ADR-0651), so one is cross-built from Windows too, and
 * `tools/packageMac.ts` packs it. `deno desktop` compiles the app into a bundle even under
 * `--hmr`, and finds a worker module, the page or a font folder only when the command names it
 * with `--include`.
 *
 * The VS Code launch configuration cannot run a script, so it spells the same command out, and
 * tools/tests/desktopApp.test.ts holds it to `desktopArguments("dev", "windows")`. On Windows the
 * workflow packs the download with `deno task package:windows`, which builds through
 * `build:windows`.
 *
 * ```mermaid
 * flowchart LR
 *   DevApp[deno task dev:app] -->|dev| Script[tools/desktopApp.ts]
 *   BuildWindows[deno task build:windows] -->|build windows| Script
 *   BuildLinux[deno task build:linux] -->|build linux, cross-built from Windows| Script
 *   BuildLinux --> PackageLinux[tools/packageLinux.ts: the .tar.gz]
 *   PackageMac[deno task package:mac] --> BuildMac[deno task build:mac, arm64 or x64]
 *   BuildMac -->|build macos, cross-built off a Mac| Script
 *   BuildDesktop[deno task build:desktop] -->|build, this computer| Script
 *   Workflow[desktop.yml] --> PackageWindows[deno task package:windows]
 *   PackageWindows --> BuildWindows
 *   Workflow --> BuildDesktop
 *   Script -->|one include list and one set of grants| Desktop[deno desktop]
 * ```
 *
 * This script runs another process. The app's shell host holds `--allow-run` on every platform,
 * because the folder the app is installed in is not known when it is built (ADR-0490); the host
 * never starts a program itself. It hands the core the one executable it was started from, by
 * path, for Code Mode's child processes, and the credential worker on Linux `secret-tool`, which
 * keeps the keys of the models in the keyring (#1462, ADR-0352). tools/tests/desktopApp.test.ts
 * checks that every command that runs the app grants it and no command grants anything else.
 */
import { check, oneOf } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import { printError } from "./terminal.ts";
import { fileIsDevBundle } from "./devLive/devBundleMarker.ts";

/**
 * What the script does: run the app with hot reload, or build it into `dist/notorious`.
 */
export const DESKTOP_MODES = ["dev", "build"] as const;

/**
 * One of `DESKTOP_MODES`.
 */
export type DesktopMode = (typeof DESKTOP_MODES)[number];

/**
 * The platforms the app is built for, named as the Desktop workflow's runners name them.
 */
export const DESKTOP_PLATFORMS = ["windows", "macos", "linux"] as const;

/**
 * One of `DESKTOP_PLATFORMS`.
 */
export type DesktopPlatform = (typeof DESKTOP_PLATFORMS)[number];

/**
 * The processor kinds a macOS build is made for: Apple silicon and Intel.
 */
export const MACOS_ARCHITECTURES = ["arm64", "x64"] as const;

/**
 * One of `MACOS_ARCHITECTURES`.
 */
export type MacArchitecture = (typeof MACOS_ARCHITECTURES)[number];

/**
 * The module the app starts from, given to `deno desktop` last.
 */
export const DESKTOP_ENTRY = "apps/desktop/window.ts";

/**
 * Where a build is written: a folder on Windows and Linux, a bundle beside it on macOS.
 */
export const BUILD_OUTPUT = "dist/notorious";

/**
 * Every file and folder the app carries, relative to the repository root: the core worker and
 * every thread it starts (the vault, collaboration, export, history, dialog, credential, solve,
 * rates, model, stream, link preview, update, search, sync, compaction and storage probe workers), the page's two scripts and its style sheet
 * (ADR-0167), the changelog What's new reads, the license and the third-party notices Settings,
 * About shows (#1201), the tray's icon, each window's icon (#1224), and the font folder with its
 * CJK slices and block faces (ADR-0261, ADR-0263). The order is the VS Code launch
 * configuration's, which spells the list out.
 */
export const DESKTOP_INCLUDES: readonly string[] = Object.freeze([
  "apps/desktop/coreWorker.ts",
  "apps/desktop/storageProbeWorker.ts",
  "packages/collaboration-server/src/worker.ts",
  "apps/desktop/plugins/workers/boardWorker.ts",
  "apps/desktop/workers/vaultWorker.ts",
  "apps/desktop/workers/contentWorker.ts",
  "apps/desktop/workers/exportWorker.ts",
  "apps/desktop/workers/historyWorker.ts",
  "apps/desktop/workers/searchWorker.ts",
  "packages/vault/src/worker.ts",
  "packages/vault/src/exportWorker.ts",
  "packages/vault/src/compactionWorker.ts",
  "packages/collaboration-server/src/replayWorker.ts",
  "packages/shell/src/dialogWorker.ts",
  "packages/shell/src/credentialWorker.ts",
  "packages/solve-engine/src/worker.ts",
  "packages/solve-engine/src/ratesWorker.ts",
  "packages/core/src/modelWorker.ts",
  "packages/ai-providers/src/streamWorker.ts",
  "packages/core/src/embedPreviewWorker.ts",
  "packages/core/src/linkPreviewWorker.ts",
  "packages/core/src/updateWorker.ts",
  "packages/mcp-code-mode/src/checker/worker.ts",
  "packages/search/src/worker.ts",
  "packages/sync/src/worker.ts",
  "apps/desktop/ui/generated/page.js",
  "apps/desktop/ui/generated/page.second.js",
  "apps/desktop/ui/generated/page.css",
  "CHANGELOG.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "packages/ui/brand/png/favicon-32.png",
  "apps/desktop/icons/notorious.ico",
  "packages/ui/fonts",
]);

/**
 * The system libraries the Windows app loads by full path: the window frame's two (ADR-0009),
 * the folder dialog's four (ADR-0010) and Credential Manager's one (#1439, ADR-0207 addendum). tools/tests/desktopApp.test.ts holds the flag built from these to
 * `WIN32_FFI_FLAG` in `@notorious/shell`, which the code that loads them uses.
 */
export const WINDOWS_FFI_LIBRARIES: readonly string[] = Object.freeze([
  "C:/Windows/System32/user32.dll",
  "C:/Windows/System32/dwmapi.dll",
  "C:/Windows/System32/ole32.dll",
  "C:/Windows/System32/oleaut32.dll",
  "C:/Windows/System32/shell32.dll",
  "C:/Windows/System32/kernel32.dll",
  "C:/Windows/System32/advapi32.dll",
]);

/**
 * The system frameworks the macOS app loads by full path: the Keychain's three (#1462, ADR-0352)
 * and Core Services, which opens a link (ADR-0676). tools/tests/desktopApp.test.ts holds them to
 * `KEYCHAIN_LIBRARIES` and `MAC_LINK_LIBRARIES` in `@notorious/shell`, which the code that loads
 * them uses.
 */
export const MACOS_FFI_LIBRARIES: readonly string[] = Object.freeze([
  "/System/Library/Frameworks/Security.framework/Security",
  "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation",
  "/usr/lib/libSystem.B.dylib",
  "/System/Library/Frameworks/CoreServices.framework/CoreServices",
]);

/**
 * The one library the Linux app loads, in each place a distribution keeps it: GIO, which opens a
 * link (ADR-0676). tools/tests/desktopApp.test.ts holds them to `GIO_LIBRARIES` in
 * `@notorious/shell`, which the code that loads it uses.
 */
export const LINUX_FFI_LIBRARIES: readonly string[] = Object.freeze([
  "/usr/lib/x86_64-linux-gnu/libgio-2.0.so.0",
  "/usr/lib64/libgio-2.0.so.0",
  "/usr/lib/libgio-2.0.so.0",
  "/lib/x86_64-linux-gnu/libgio-2.0.so.0",
]);

/**
 * The one program the Linux app may run: the Secret Service's command line tool (#1462,
 * ADR-0352). tools/tests/desktopApp.test.ts holds it to `SECRET_TOOL` in `@notorious/shell`.
 */
export const LINUX_RUN_PROGRAMS: readonly string[] = Object.freeze(["secret-tool"]);

/**
 * The icon each platform's build takes: an .ico on Windows, a .png on macOS, and none on Linux,
 * where `deno desktop` documents no icon.
 */
export const BUILD_ICONS: Readonly<Record<DesktopPlatform, string | null>> = Object.freeze({
  windows: "apps/desktop/icons/notorious.ico",
  macos: "packages/ui/brand/png/app-icon/mac-1024.png",
  linux: null,
});

/**
 * The target `deno desktop --target` takes when a platform's build is made on another computer.
 * Linux x64 is cross-built from Windows (#1578, ADR-0366): `deno desktop` downloads the Linux
 * runtime and webview backend and writes the same folder a Linux computer would. A macOS build
 * is cross-built the same way (ADR-0651), for Apple silicon unless an architecture is named;
 * `MACOS_TARGETS` holds both.
 */
export const BUILD_TARGETS: Readonly<Record<DesktopPlatform, string>> = Object.freeze({
  windows: "x86_64-pc-windows-msvc",
  macos: "aarch64-apple-darwin",
  linux: "x86_64-unknown-linux-gnu",
});

/**
 * The target of each macOS architecture: Apple silicon and Intel. A macOS build always names one
 * of these, on a Mac as well as off it, so the release workflow's two macOS downloads are made
 * the same way on the same runner (ADR-0651).
 */
export const MACOS_TARGETS: Readonly<Record<MacArchitecture, string>> = Object.freeze({
  arm64: "aarch64-apple-darwin",
  x64: "x86_64-apple-darwin",
});

/**
 * The permissions the app holds on `platform`: read, write and the environment, running a
 * program (the shell host's own; each thread it starts is handed only what it needs, the core the
 * one executable it was started from, ADR-0490), the network to any host for the models a person
 * adds (ADR-0213), the one system reading `hostname` that the AI SDK's `ai` package makes when it
 * loads and that only the chat's stream worker is handed on (ADR-0532), on Windows only the seven
 * libraries above, on macOS only the Keychain's three and Core Services, and on Linux only GIO, in each
 * place a distribution keeps it (ADR-0676). On Linux the credential worker runs only `secret-tool`.
 */
export function desktopPermissions(platform: DesktopPlatform): string[] {
  const system = platform === "windows"
    ? [`--allow-ffi=${WINDOWS_FFI_LIBRARIES.join(",")}`]
    : platform === "macos"
    ? [`--allow-ffi=${MACOS_FFI_LIBRARIES.join(",")}`]
    : [`--allow-ffi=${LINUX_FFI_LIBRARIES.join(",")}`];
  return [
    "--allow-read",
    "--allow-write",
    "--allow-env",
    "--allow-sys=hostname",
    ...system,
    "--allow-run",
    "--allow-net",
  ];
}

/**
 * The arguments after `deno desktop` that run (`dev`) or build (`build`) the app on `platform`.
 * A run reloads its Deno side with `--hmr`; a build takes the platform's icon and is written to
 * `BUILD_OUTPUT`. Both carry every include and the same permissions. A build given a `target`
 * (`crossTarget`) is made for that target instead of the computer it runs on; a run takes none.
 * The macOS icon is a `.png` that `deno desktop` turns into an `.icns` with `iconutil`, which only
 * a Mac has, so a macOS build made on another computer (`host`) carries no icon and says so in
 * the docs; the release workflow builds it on a Mac.
 */
export function desktopArguments(
  mode: DesktopMode,
  platform: DesktopPlatform,
  target: string | null = null,
  host: DesktopPlatform | null = platform,
): string[] {
  const icon = platform === "macos" && host !== "macos" ? null : BUILD_ICONS[platform];
  const leading = mode === "dev" ? ["--hmr"] : icon === null ? [] : ["--icon", icon];
  const cross = mode === "build" && target !== null ? ["--target", target] : [];
  const trailing = mode === "build" ? [...cross, "--output", BUILD_OUTPUT] : [];
  return [
    ...leading,
    ...desktopPermissions(platform),
    ...DESKTOP_INCLUDES.flatMap((path) => ["--include", path]),
    ...trailing,
    DESKTOP_ENTRY,
  ];
}

/**
 * The platform `Deno.build.os` names, or null for one the app is not built for.
 */
export function hostPlatform(os: string): DesktopPlatform | null {
  if (os === "windows" || os === "linux") return os;
  if (os === "darwin") return "macos";
  return null;
}

/**
 * What a build for `platform` on a computer of kind `host` needs: no target when the two are the
 * same (`deno desktop` builds for the computer it runs on), and the platform's `BUILD_TARGETS`
 * entry when they differ. A macOS build always names its architecture's `MACOS_TARGETS` entry
 * (Apple silicon when none is given), so an Intel build is made on an Apple silicon Mac; an
 * architecture given for any other platform is refused.
 */
export function crossTarget(
  platform: DesktopPlatform,
  host: DesktopPlatform | null,
  architecture: MacArchitecture | null = null,
): { readonly ok: true; readonly target: string | null } | {
  readonly ok: false;
  readonly refusal: string;
} {
  if (architecture !== null && platform !== "macos") {
    return { ok: false, refusal: "an architecture is named only for a macos build" };
  }
  if (platform === "macos" && architecture !== null) {
    return { ok: true, target: MACOS_TARGETS[architecture] };
  }
  if (host === platform) return { ok: true, target: null };
  return { ok: true, target: BUILD_TARGETS[platform] };
}

/**
 * What the script was asked for, or the reason it refuses.
 */
export type DesktopRequest =
  | {
    readonly ok: true;
    readonly mode: DesktopMode;
    readonly platform: DesktopPlatform;
    /**
     * The macOS architecture named, present only for a macOS build that names one.
     */
    readonly architecture?: MacArchitecture;
  }
  | { readonly ok: false; readonly refusal: string };

const MODE = oneOf(DESKTOP_MODES);
const PLATFORM = oneOf(DESKTOP_PLATFORMS);
const ARCHITECTURE = oneOf(MACOS_ARCHITECTURES);

/**
 * Reads the script's arguments: a mode, then optionally a platform, which defaults to the
 * computer it runs on (`os`, as `Deno.build.os` names it), and for a macOS build optionally an
 * architecture (`arm64` or `x64`). Anything else is refused.
 */
export function readDesktopRequest(args: readonly string[], os: string): DesktopRequest {
  const usage = "usage: tools/desktopApp.ts dev|build [windows|macos [arm64|x64]|linux]";
  if (args.length < 1 || args.length > 3) return { ok: false, refusal: usage };
  const mode = check(MODE, args[0], "the mode");
  if (!mode.ok) return { ok: false, refusal: `${mode.problem.path} ${mode.problem.message}` };
  // With a platform named, the computer it runs on does not matter.
  if (args.length >= 2) {
    const platform = check(PLATFORM, args[1], "the platform");
    if (!platform.ok) {
      return { ok: false, refusal: `${platform.problem.path} ${platform.problem.message}` };
    }
    if (args.length === 2) return { ok: true, mode: mode.value, platform: platform.value };
    // A third word is the macOS architecture, and only a macOS build has one.
    if (platform.value !== "macos" || mode.value !== "build") {
      return { ok: false, refusal: `${usage}; an architecture is named only for a macos build` };
    }
    const architecture = check(ARCHITECTURE, args[2], "the architecture");
    if (!architecture.ok) {
      return {
        ok: false,
        refusal: `${architecture.problem.path} ${architecture.problem.message}`,
      };
    }
    return {
      ok: true,
      mode: mode.value,
      platform: platform.value,
      architecture: architecture.value,
    };
  }
  // No platform named: this computer's own.
  const host = hostPlatform(os);
  if (host === null) return { ok: false, refusal: `the app is not built for ${os}; ${usage}` };
  return { ok: true, mode: mode.value, platform: host };
}

/**
 * The included paths missing under `root`, so a run refuses plainly (a page not yet bundled
 * names `deno task bundle`) instead of building an app that cannot open. A path holding a null
 * character names no file and is refused with an `ArgumentError`; a file that exists but cannot
 * be read (a permission refused) is not missing, so its error is thrown as it is.
 */
export async function missingFiles(root: URL, paths: readonly string[]): Promise<string[]> {
  const missing: string[] = [];
  for (const path of paths) {
    if (path.includes("\u0000")) {
      throw new ArgumentError({ message: "an included path holds a null character" });
    }
    try {
      await Deno.stat(new URL(path, root));
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      missing.push(path);
    }
  }
  return missing;
}

/**
 * Runs `deno desktop` for the request in `args` from the repository root, answering its exit
 * code: 2 for arguments it refuses, 1 for files that are missing.
 */
async function main(args: readonly string[]): Promise<number> {
  const request = readDesktopRequest(args, Deno.build.os);
  if (!request.ok) {
    printError(request.refusal);
    return 2;
  }
  // A run is always of this computer's app; a build for another platform names its target.
  const host = hostPlatform(Deno.build.os);
  const cross = request.mode === "build"
    ? crossTarget(request.platform, host, request.architecture ?? null)
    : { ok: true as const, target: null };
  if (!cross.ok) {
    printError(cross.refusal);
    return 2;
  }
  const root = new URL("../", import.meta.url);
  const missing = await missingFiles(root, DESKTOP_INCLUDES);
  if (missing.length > 0) {
    printError(`The app cannot be run or built; missing: ${missing.join(", ")}.`);
    printError(
      "Run deno task bundle first if the page under apps/desktop/ui/generated is missing.",
    );
    return 1;
  }
  // A bundle from deno task page:dev holds the hot apply runtime and is never run or packaged.
  if (await fileIsDevBundle(new URL("apps/desktop/ui/generated/page.js", root))) {
    printError("This is a dev bundle from deno task page:dev; run deno task bundle.");
    return 1;
  }
  const status = await new Deno.Command(Deno.execPath(), {
    args: ["desktop", ...desktopArguments(request.mode, request.platform, cross.target, host)],
    cwd: root,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  }).spawn().status;
  return status.code;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
