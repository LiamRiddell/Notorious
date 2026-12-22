/**
 * @module
 * Opening a web page or an email address on macOS (ADR-0676): the address becomes a Core
 * Foundation URL with `CFURLCreateWithBytes` and goes to `LSOpenCFURLRef` of Launch Services, which
 * opens it in the person's default browser or mail program. The calls run in the dialog worker,
 * which the shell host starts for one request, fenced to Core Foundation and Core Services by full
 * path, with no folder access and no `--allow-run`; no program is started and nothing is passed to
 * a shell.
 *
 * As in the Keychain adapter (macKeychain.ts), the worker holds addresses as plain numbers, since
 * Deno refuses a raw pointer call to a thread whose FFI grant names libraries (ADR-0034): the URL
 * is a `usize`, the address is a buffer, and the optional second result of `LSOpenCFURLRef` (the
 * URL launched) is not asked for, so it is a null address and nothing of it is held. The URL made
 * is released with `CFRelease` on every path, a thrown call included.
 *
 * The logic is written over `MacLinkSymbols`, the three calls it needs, so it is tested against
 * fakes; `loadMacLinkCalls` binds the real frameworks. The signatures are Apple's:
 *
 * - `CFURLRef CFURLCreateWithBytes(CFAllocatorRef allocator, const UInt8 *URLBytes, CFIndex length,
 *   CFStringEncoding encoding, CFURLRef baseURL)`, null when the bytes make no URL; the allocator
 *   and base are null, the encoding is `kCFStringEncodingUTF8` (0x08000100).
 * - `OSStatus LSOpenCFURLRef(CFURLRef inURL, CFURLRef *outLaunchedURL)`, where `outLaunchedURL`
 *   may be null and 0 (`noErr`) is the only success.
 * - `void CFRelease(CFTypeRef cf)`.
 *
 * ```mermaid
 * flowchart LR
 *   ADDRESS["address, read by readHref"] -->|"CFURLCreateWithBytes"| URL["CFURL"]
 *   URL -->|"LSOpenCFURLRef"| LAUNCH["Launch Services opens the default program"]
 *   URL -->|"CFRelease, always"| FREE["released"]
 *   URL -.->|"null: not a URL"| NONE["not opened"]
 * ```
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { linkAddressBytes } from "./linkAddress.ts";
import { KEYCHAIN_LIBRARIES } from "./macKeychain.ts";

/**
 * The frameworks the link worker may load on macOS, by full path: Core Foundation, which makes
 * and releases the URL, and Core Services, which holds Launch Services.
 */
export const MAC_LINK_LIBRARIES = Object.freeze(
  {
    coreFoundation: KEYCHAIN_LIBRARIES.coreFoundation,
    coreServices: "/System/Library/Frameworks/CoreServices.framework/CoreServices",
  } as const,
);

/**
 * `kCFStringEncodingUTF8`: the encoding the address's bytes are in.
 */
export const CF_STRING_ENCODING_UTF8 = 0x08000100;

/**
 * The OSStatus of a launch that worked (`noErr`).
 */
export const LS_NO_ERROR = 0;

/**
 * The calls the logic needs. Addresses are numbers: a URL that was not made is `0n`.
 */
export interface MacLinkSymbols {
  /**
   * Makes a URL from the address's UTF-8 bytes; `0n` when Core Foundation makes none.
   */
  readonly createUrl: (bytes: Uint8Array) => bigint;
  /**
   * Opens the URL in its default program; answers the OSStatus, 0 when it was opened.
   */
  readonly open: (url: bigint) => number;
  /**
   * Releases the URL `createUrl` made.
   */
  readonly release: (url: bigint) => void;
}

/**
 * Opens `url` through `symbols`. Answers false when Core Foundation makes no URL of it or Launch
 * Services refuses it (no program for it, or an error status); throws an ArgumentError, before any
 * call, for an address that is not a web page or an email address, and passes on what a call
 * throws. The URL made is released on every path.
 */
export function openOnMac(symbols: MacLinkSymbols, url: string): boolean {
  const bytes = linkAddressBytes(url);
  // Core Foundation takes the length without the NUL a C string ends in.
  const made = symbols.createUrl(bytes.subarray(0, bytes.byteLength - 1));
  if (made === 0n) return false;
  try {
    return symbols.open(made) === LS_NO_ERROR;
  } finally {
    symbols.release(made);
  }
}

const CORE_FOUNDATION = {
  CFURLCreateWithBytes: {
    parameters: ["usize", "buffer", "isize", "u32", "usize"],
    result: "usize",
  },
  CFRelease: { parameters: ["usize"], result: "void" },
} as const;

const CORE_SERVICES = {
  LSOpenCFURLRef: { parameters: ["usize", "usize"], result: "i32" },
} as const;

/**
 * The real calls, bound once; null off macOS and without the grant.
 */
let bound: MacLinkSymbols | null | undefined;

/**
 * Binds the two frameworks, or answers null where links cannot be opened from here: not macOS, no
 * FFI grant for them, or a framework that does not load (which is logged).
 */
export function loadMacLinkCalls(): MacLinkSymbols | null {
  if (bound !== undefined) return bound;
  bound = null;
  if (Deno.build.os !== "darwin") return null;
  try {
    const foundation = Deno.dlopen(MAC_LINK_LIBRARIES.coreFoundation, CORE_FOUNDATION).symbols;
    const services = Deno.dlopen(MAC_LINK_LIBRARIES.coreServices, CORE_SERVICES).symbols;
    bound = {
      createUrl: (bytes) =>
        BigInt(
          foundation.CFURLCreateWithBytes(
            0n,
            bytes,
            BigInt(bytes.byteLength),
            CF_STRING_ENCODING_UTF8,
            0n,
          ),
        ),
      // The second argument is the optional "URL launched", asked for by nobody: a null address.
      open: (url) => services.LSOpenCFURLRef(url, 0n),
      release: (url) => foundation.CFRelease(url),
    };
  } catch (error) {
    // A thread without the FFI grant cannot reach the frameworks, and that is all it means here;
    // any other failure to load a system library is logged, and none is offered either way.
    if (!(error instanceof Deno.errors.NotCapable)) logError(UnexpectedError.from(error, "shell"));
    bound = null;
  }
  return bound;
}
