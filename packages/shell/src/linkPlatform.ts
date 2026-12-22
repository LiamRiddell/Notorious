/**
 * @module
 * Which system library opens a link on each system, and what the dialog worker may load to do it
 * (ADR-0119, ADR-0676): Windows through `ShellExecuteW` of `shell32.dll` (win32Dialog.ts), macOS
 * through Launch Services (macLinks.ts) and Linux through GIO (linuxLinks.ts). Each is the same one
 * call, `open(url)`, so this is the one place that says which belongs to which system and what the
 * worker is granted for it; the host that starts the worker, the build that grants the app its
 * permissions and the worker that loads the library all read the same answer. The libraries are
 * not the folder dialog's: a system with no folder dialog (macOS, Linux) can still open links.
 *
 * ```mermaid
 * flowchart LR
 *   OS["Deno.build.os"] -->|"windows"| WIN["shell32.dll: ShellExecuteW"]
 *   OS -->|"darwin"| MAC["CoreFoundation + CoreServices: LSOpenCFURLRef"]
 *   OS -->|"linux"| LIN["libgio-2.0.so.0: g_app_info_launch_default_for_uri"]
 *   WIN & MAC & LIN --> OPEN["open(url): opened or not"]
 * ```
 */
import { NotSupportedError } from "@notorious/validation/errors";
import { GIO_LIBRARIES, loadLinuxLinkCalls, openOnLinux } from "./linuxLinks.ts";
import { loadMacLinkCalls, MAC_LINK_LIBRARIES, openOnMac } from "./macLinks.ts";
import { DIALOG_LIBRARIES, openInBrowser } from "./win32Dialog.ts";

/**
 * A system that has a library to open links with.
 */
export type LinkPlatform = "windows" | "macos" | "linux";

/**
 * The platform of a Deno build target, or null for a system with no link adapter of ours.
 */
export function linkPlatform(os: string = Deno.build.os): LinkPlatform | null {
  if (os === "windows") return "windows";
  if (os === "darwin") return "macos";
  if (os === "linux") return "linux";
  return null;
}

/**
 * The system libraries the dialog worker may load to open links on `platform`, by full path:
 * Windows' dialog libraries (which the folder dialog needs as well), the two macOS frameworks, or
 * every place `libgio-2.0.so.0` may be kept on Linux.
 */
export function linkLibraries(platform: LinkPlatform | null): readonly string[] {
  if (platform === "windows") return Object.values(DIALOG_LIBRARIES);
  if (platform === "macos") return Object.values(MAC_LINK_LIBRARIES);
  if (platform === "linux") return GIO_LIBRARIES;
  return [];
}

/**
 * True when this process has been granted the libraries it needs to open links: on Windows and
 * macOS every one of them, on Linux the one library on any of its places. Whether a granted
 * Linux library is there is found when the worker loads it.
 */
export function linkLibrariesGranted(
  platform: LinkPlatform | null = linkPlatform(),
  granted: (path: string) => boolean = (path) =>
    Deno.permissions.querySync({ name: "ffi", path }).state === "granted",
): boolean {
  const libraries = linkLibraries(platform);
  if (libraries.length === 0) return false;
  return platform === "linux" ? libraries.some(granted) : libraries.every(granted);
}

/**
 * Opens a web page or an email address in the person's default program on this system, from a
 * thread granted this system's libraries. Answers whether the system opened it; throws an
 * ArgumentError for an address that is not a web page or an email address, and a NotSupportedError
 * where the libraries are not here or not granted.
 */
export function openLinkOnThisSystem(url: string, platform = linkPlatform()): boolean {
  if (platform === "windows") return openInBrowser(url);
  if (platform === "macos") {
    const symbols = loadMacLinkCalls();
    if (symbols !== null) return openOnMac(symbols, url);
  }
  if (platform === "linux") {
    const symbols = loadLinuxLinkCalls();
    if (symbols !== null) return openOnLinux(symbols, url);
  }
  throw new NotSupportedError({ message: "links can't be opened from here", part: "shell" });
}
