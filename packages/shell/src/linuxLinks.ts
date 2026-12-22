/**
 * @module
 * Opening a web page or an email address on Linux (ADR-0676): `g_app_info_launch_default_for_uri`
 * of GIO, the library GTK 3 and every GNOME and KDE session already bring, which finds the default
 * program for the address's scheme (the person's `mimeapps.list` and the desktop files) and starts
 * it. The call runs in the dialog worker, which the shell host starts for one request, fenced to
 * `libgio-2.0.so.0` by full path with no folder access and no `--allow-run`; Notorious starts no
 * program itself, never `xdg-open`, and nothing is passed to a shell. The address is one argument
 * of one C call and one `%u` of the desktop file's own `Exec` line, so quotes, `&`, `;` and
 * `$(...)` in it are only characters.
 *
 * As in the other adapters, the worker holds addresses as plain numbers and buffers, since Deno
 * refuses a raw pointer call to a thread whose FFI grant names libraries (ADR-0034): the address is
 * a NUL-ended buffer, the launch context is a null address (GIO makes its own), and the `GError`
 * the call may set is an eight byte buffer that receives its address, which `g_error_free` frees on
 * every path. The error's words are never read, since they can hold the address.
 *
 * GIO's file is `libgio-2.0.so.0` in a folder that depends on the distribution, so the grant and
 * the load name each place it is kept (`GIO_LIBRARIES`), and the worker loads the first that is
 * there.
 *
 * The logic is written over `LinuxLinkSymbols`, the two calls it needs, so it is tested against
 * fakes; `loadLinuxLinkCalls` binds the real library.
 *
 * ```mermaid
 * flowchart LR
 *   ADDRESS["address, read by readHref"] -->|"g_app_info_launch_default_for_uri"| GIO["GIO finds the default program"]
 *   GIO -->|"starts it with the address as %u"| PROGRAM["the browser or mail program"]
 *   GIO -.->|"FALSE and a GError"| FREE["g_error_free, not opened"]
 * ```
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { linkAddressBytes } from "./linkAddress.ts";

/**
 * Where `libgio-2.0.so.0` is kept on the Linux systems the build is made for (x86-64): Debian,
 * Ubuntu and their relatives, Fedora and openSUSE, Arch, and the older merged-folder name. The
 * `--allow-ffi` grant names exactly these and nothing else.
 */
export const GIO_LIBRARIES: readonly string[] = Object.freeze([
  "/usr/lib/x86_64-linux-gnu/libgio-2.0.so.0",
  "/usr/lib64/libgio-2.0.so.0",
  "/usr/lib/libgio-2.0.so.0",
  "/lib/x86_64-linux-gnu/libgio-2.0.so.0",
]);

/**
 * The calls the logic needs. Addresses are numbers; `0n` is a null address.
 */
export interface LinuxLinkSymbols {
  /**
   * Launches the default program for the NUL-ended address. Answers GLib's boolean (0 when it did
   * not launch), and writes the address of a `GError` into `failure`'s one slot when it set one.
   */
  readonly launch: (address: Uint8Array, failure: BigUint64Array) => number;
  /**
   * Frees the `GError` at `error`.
   */
  readonly freeError: (error: bigint) => void;
}

/**
 * Opens `url` through `symbols`. Answers false when GIO could not launch a program for it (none is
 * set for its scheme, or the program failed to start); throws an ArgumentError, before any call,
 * for an address that is not a web page or an email address, and passes on what a call throws. A
 * `GError` the call set is freed on every path.
 */
export function openOnLinux(symbols: LinuxLinkSymbols, url: string): boolean {
  const address = linkAddressBytes(url);
  const failure = new BigUint64Array(1);
  try {
    const launched = symbols.launch(address, failure);
    // GLib sets an error exactly when it answers FALSE; an answer that disagrees is no success.
    return launched !== 0 && (failure[0] ?? 0n) === 0n;
  } finally {
    const error = failure[0] ?? 0n;
    if (error !== 0n) symbols.freeError(error);
  }
}

// GIO names its functions in C; each is bound under a name that says what it does.
const GIO = {
  launchDefaultForUri: {
    name: "g_app_info_launch_default_for_uri",
    parameters: ["buffer", "usize", "buffer"],
    result: "i32",
  },
  freeError: { name: "g_error_free", parameters: ["usize"], result: "void" },
} as const;

/**
 * The real calls, bound once; null off Linux and without the grant.
 */
let bound: LinuxLinkSymbols | null | undefined;

/**
 * Loads the first of `GIO_LIBRARIES` that is there. A path this thread has no grant for ends the
 * search quietly, since it means the same for every other; a path with no library on it is tried
 * past, and when none loads the last failure is logged.
 */
function loadGio(): Deno.DynamicLibrary<typeof GIO>["symbols"] | null {
  let lastFailure: unknown = null;
  for (const path of GIO_LIBRARIES) {
    try {
      return Deno.dlopen(path, GIO).symbols;
    } catch (error) {
      if (error instanceof Deno.errors.NotCapable) return null;
      lastFailure = error;
    }
  }
  if (lastFailure !== null) logError(UnexpectedError.from(lastFailure, "shell"));
  return null;
}

/**
 * Binds GIO, or answers null where links cannot be opened from here: not Linux, no FFI grant for
 * the library, or no library on any of its places (which is logged).
 */
export function loadLinuxLinkCalls(): LinuxLinkSymbols | null {
  if (bound !== undefined) return bound;
  bound = null;
  if (Deno.build.os !== "linux") return null;
  const gio = loadGio();
  if (gio === null) return null;
  bound = {
    // The launch context is null: GIO makes its own, with no window to belong to.
    launch: (address, failure) => gio.launchDefaultForUri(address, 0n, failure),
    freeError: (error) => gio.freeError(error),
  };
  return bound;
}
